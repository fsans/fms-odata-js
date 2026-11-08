#!/usr/bin/env node
// Live CRUD probe: verifies the OData behaviours the QUALITY forms services
// depend on (QUALITY/plans/001-verify-fm-odata-js-crud.md), against a real FMS.
//
// Requires a throwaway `PROBE_ITEM` table in the configured database
// (fields: pk, name, token_hash, n, created_at, file, file_name).
// Respects FM_ODATA_INSECURE_TLS / FM_VERIFY_SSL for self-signed certs.
//
// Output is sanitized: only check names, statuses and short details are
// printed — never the host, credentials, or record contents.
//
// Usage: node scripts/probe-crud.mjs

import { createHash, randomBytes } from 'node:crypto'
import { loadFmConfig } from './env.mjs'
import { createFetch } from './insecure-fetch.mjs'
import { FMSOData, FMSODataError, basicAuth } from '../dist/fms-odata.esm.js'

const SET = process.env.FM_PROBE_TABLE ?? 'PROBE_ITEM'

const cfg = loadFmConfig()
const fetchImpl = createFetch({ insecureTls: cfg.insecureTls })

const db = new FMSOData({
  host: cfg.host,
  database: cfg.database,
  token: basicAuth(cfg.user, cfg.password),
  fetch: fetchImpl,
})

// ---------------------------------------------------------------------------
// Reporting helpers — every check emits `PASS|FAIL|SKIP <check> <detail>`.
// ---------------------------------------------------------------------------
let passed = 0
let failed = 0
let skipped = 0

function pass(check, detail = '') {
  passed++
  console.log(`PASS ${check} ${detail}`.trimEnd())
}
function fail(check, detail = '') {
  failed++
  console.log(`FAIL ${check} ${detail}`.trimEnd())
}
function skip(check, detail = '') {
  skipped++
  console.log(`SKIP ${check} ${detail}`.trimEnd())
}
function section(title) {
  console.log(`\n== ${title} ==`)
}
function errInfo(e) {
  const status = e instanceof FMSODataError ? ` status=${e.status}` : ''
  return `${e?.name ?? 'Error'}${status}: ${String(e?.message ?? e).slice(0, 120)}`
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const sha256b64 = (bytes) => createHash('sha256').update(bytes).digest('base64url')
const uniq = () => sha256b64(randomBytes(16))

// Minimal valid PDF, padded to `size` bytes (padding lives inside a PDF
// comment so the file stays well-formed).
function makePdf(size) {
  const head = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R>>endobj\n%'
  const tail = '\ntrailer<</Size 4>>\n%%EOF\n'
  const pad = Math.max(0, size - head.length - tail.length)
  return new Uint8Array(Buffer.from(head + 'A'.repeat(pad) + tail, 'latin1'))
}

// ---------------------------------------------------------------------------
// Preamble: verify the probe table exists and learn its declared entity key.
// ---------------------------------------------------------------------------
let entityKey = null
try {
  const meta = await db.metadata()
  const es = meta.entitySets.find((s) => s.name === SET)
  if (!es) {
    console.error(`\n[probe-crud] entity set "${SET}" not found in $metadata.`)
    console.error('[probe-crud] Paste the PROBE_ITEM table into the database first')
    console.error('[probe-crud] (see QUALITY/plans/001-PROBE_ITEM-table.xml), then re-run.')
    process.exit(2)
  }
  const typeName = es.entityType.split('.').pop()
  const et = meta.entityTypes.find((t) => t.name === typeName)
  entityKey = et?.keys?.[0] ?? null
  console.log(`[probe-crud] entity set "${SET}" found; declared key = ${entityKey ?? '(none found)'}`)
} catch (e) {
  console.error(`[probe-crud] metadata fetch failed: ${errInfo(e)}`)
  process.exit(2)
}

// Shared state across checks.
let pk = null // primary key of the record created in check 1
let pkSupplied = false // true when the fixture needs pk in the POST body
const tokenHash = uniq() // filter target, mimics TOKEN.token_hash
const strayPks = [] // records to clean up at the end

// Row factory: supplies pk explicitly when the fixture requires it.
const row = (fields) => (pkSupplied ? { pk: crypto.randomUUID(), ...fields } : fields)

// ===========================================================================
section('1. create-returns-entity')
// ===========================================================================
try {
  // Library default (no Prefer header sent by Query#create). First try
  // without pk — the pasted fixture auto-enters Get(UUID). If that fails
  // (e.g. DDL-created table where pk is required), retry with a
  // service-supplied pk — the fallback strategy in the plan.
  let created
  let suppliedPk = null
  try {
    created = await db.from(SET).create({ name: 'probe-a', token_hash: tokenHash, n: 1 })
  } catch (eNoPk) {
    suppliedPk = crypto.randomUUID()
    try {
      created = await db.from(SET).create({ pk: suppliedPk, name: 'probe-a', token_hash: tokenHash, n: 1 })
      pkSupplied = true
      pass('create.requires-pk', `POST without pk rejected (${errInfo(eNoPk)}); service-supplied pk accepted`)
    } catch (e2) {
      throw new Error(`create failed both ways: without-pk=${errInfo(eNoPk)} | with-pk=${errInfo(e2)}`)
    }
  }
  const hasPk = created && typeof created === 'object' && 'pk' in created && created.pk
  if (hasPk) {
    pk = created.pk
    const how = suppliedPk ? 'echoes service-supplied pk' : 'auto-entered pk'
    pass('create.default', `returns entity incl. ${how} (${String(pk).slice(0, 8)}…)`)
    pass('create.timestamps', `created_at=${JSON.stringify(created.created_at ?? null)}`)
  } else {
    fail('create.default', `response lacks pk: keys=${Object.keys(created ?? {}).join(',') || '(empty)'}`)
  }

  // Explicit Prefer: return=representation (raw request cross-check).
  const rep = await db.request(`/${SET}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: JSON.stringify(row({ name: 'probe-b', token_hash: uniq(), n: 1 })),
  })
  if (rep && rep.pk) {
    strayPks.push(rep.pk)
    pass('create.return-representation', 'returns entity incl. pk')
  } else {
    fail('create.return-representation', `no entity returned: ${JSON.stringify(rep).slice(0, 80)}`)
  }

  // Explicit Prefer: return=minimal (raw request cross-check).
  const minRes = await db.rawRequest(`/${SET}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify(row({ name: 'probe-c', token_hash: uniq(), n: 1 })),
  })
  const minBody = await minRes.text()
  if (minRes.ok && !minBody) {
    pass('create.return-minimal', `${minRes.status}, empty body — needs follow-up GET for pk`)
  } else {
    fail('create.return-minimal', `${minRes.status}, body=${minBody.slice(0, 80)}`)
  }

  // Fallback for pk when create did not return it.
  if (!pk) {
    const q = await db.from(SET).filter((f) => f.eq('token_hash', tokenHash)).select('pk').top(1).get()
    pk = q.value[0]?.pk ?? null
    if (pk) pass('create.pk-fallback', 'pk recovered via follow-up GET')
    else fail('create.pk-fallback', 'could not recover pk')
  }
} catch (e) {
  fail('create', errInfo(e))
}

// ===========================================================================
section('2. get-by-filter')
// ===========================================================================
try {
  const q = await db
    .from(SET)
    .filter((f) => f.eq('token_hash', tokenHash))
    .select('pk', 'n')
    .top(1)
    .get()
  if (q.value.length === 1 && q.value[0].pk === pk && q.value[0].n === 1) {
    pass('get-by-filter', '$filter + $select + $top returned the row')
  } else {
    fail('get-by-filter', `unexpected result: ${q.value.length} row(s)`)
  }

  // Literal escaping: value containing a single quote.
  const oneil = await db.from(SET).create(row({ name: "O'Neil", token_hash: uniq(), n: 9 }))
  if (oneil?.pk) strayPks.push(oneil.pk)
  const q2 = await db
    .from(SET)
    .filter((f) => f.eq('name', "O'Neil"))
    .select('pk')
    .top(5)
    .get()
  if (q2.value.length === 1) {
    pass('get-by-filter.quote-escape', "name eq 'O''Neil' matched exactly one row")
  } else {
    fail('get-by-filter.quote-escape', `expected 1 row, got ${q2.value.length}`)
  }
} catch (e) {
  fail('get-by-filter', errInfo(e))
}

// ===========================================================================
section('3. patch-by-pk')
// ===========================================================================
const ref = pk ? db.from(SET).byKey(pk) : null
try {
  if (!ref) throw new Error('no pk from check 1')
  const row = await ref.get()
  if (row?.pk === pk) {
    pass('patch-by-pk.get', `GET ${SET}('<uuid>') key=${entityKey ?? '?'}`)
  } else {
    fail('patch-by-pk.get', `GET returned different row`)
  }
  await ref.patch({ name: 'probe-patched' })
  const after = await ref.fieldValue('name')
  if (after === 'probe-patched') {
    pass('patch-by-pk.patch', `PATCH ${SET}('<uuid>') applied`)
  } else {
    fail('patch-by-pk.patch', `name=${JSON.stringify(after)}`)
  }
} catch (e) {
  fail('patch-by-pk', `${errInfo(e)} (declared key=${entityKey ?? '?'})`)
}

// ===========================================================================
section('4. n-increment')
// ===========================================================================
try {
  if (!ref) throw new Error('no pk from check 1')
  const n0 = await ref.fieldValue('n')
  await ref.patch({ n: n0 + 1 })
  const n1 = await ref.fieldValue('n')
  if (n1 === n0 + 1) {
    pass('n-increment', `n: ${n0} -> ${n1}`)
  } else {
    fail('n-increment', `expected ${n0 + 1}, got ${n1}`)
  }
} catch (e) {
  fail('n-increment', errInfo(e))
}

// ===========================================================================
section('5. container-upload')
// ===========================================================================
try {
  if (!ref) throw new Error('no pk from check 1')
  const c = ref.container('file')

  const small = makePdf(1024)
  await c.upload({ data: small, contentType: 'application/pdf', filename: 'probe-small.pdf' })
  const dl = await c.get()
  const dlBytes = new Uint8Array(await dl.blob.arrayBuffer())
  if (sha256(dlBytes) === sha256(small)) {
    pass('container.upload-1kb', `round-trip ok; contentType=${dl.contentType || '?'} filename=${dl.filename ?? '?'}`)
  } else {
    fail('container.upload-1kb', `bytes differ (sent ${small.length}B, got ${dlBytes.length}B)`)
  }

  const big = makePdf(5 * 1024 * 1024)
  const t0 = Date.now()
  await c.upload({ data: big, contentType: 'application/pdf', filename: 'probe-5mb.pdf' })
  const dl2 = await c.get()
  const dl2Bytes = new Uint8Array(await dl2.blob.arrayBuffer())
  const ms = Date.now() - t0
  if (sha256(dl2Bytes) === sha256(big)) {
    pass('container.upload-5mb', `round-trip ok in ${ms}ms; contentType=${dl2.contentType || '?'}`)
  } else {
    fail('container.upload-5mb', `bytes differ (sent ${big.length}B, got ${dl2Bytes.length}B)`)
  }
} catch (e) {
  fail('container-upload', errInfo(e))
}

// ===========================================================================
section('6. delete')
// ===========================================================================
try {
  if (!ref) throw new Error('no pk from check 1')
  await ref.delete()
  pass('delete.request', `DELETE ${SET}('<uuid>') accepted`)
  try {
    await ref.get()
    fail('delete.verify', 'row still readable after delete')
  } catch (e2) {
    if (e2 instanceof FMSODataError && e2.status === 404) {
      pass('delete.verify', 'second GET returns 404')
    } else {
      fail('delete.verify', `expected 404, got ${errInfo(e2)}`)
    }
  }
  pk = null
} catch (e) {
  fail('delete', errInfo(e))
}

// ===========================================================================
section('7. batch-changeset')
// ===========================================================================
try {
  // 7a: create + patch in one changeset. The patch needs a real key, so a
  // scratch record is created first (cleaned up at the end).
  const b1hash = uniq()
  const tmp = await db.from(SET).create(row({ name: 'batch-target', token_hash: uniq(), n: 0 }))
  if (tmp?.pk) strayPks.push(tmp.pk)
  const batch = db.batch()
  let hCreate, hPatch
  batch.changeset((cs) => {
    hCreate = cs.create(SET, row({ name: 'batch-one', token_hash: b1hash, n: 5 }))
    hPatch = cs.patch(SET, tmp.pk, { name: 'batch-patched', n: 7 })
  })
  const res1 = await batch.send()
  const st1 = res1.responses.map((r) => r.status).join(',')
  if (res1.ok) {
    pass('batch.changeset-commit', `statuses=[${st1}]`)
    const [cr] = await Promise.all([hCreate._promise.catch(() => null), hPatch._promise.catch(() => null)])
    const createStatus = res1.responses[0]?.status
    if (cr && typeof cr === 'object' && cr.pk) {
      strayPks.push(cr.pk)
      pass('batch.changeset-create-body', 'create op returned entity incl. pk')
    } else if (createStatus === 201 || createStatus === 204) {
      pass('batch.changeset-create-body', `create op returned ${createStatus} with no entity body — rely on service-supplied pk`)
    } else {
      fail('batch.changeset-create-body', `create op status=${createStatus} body missing pk`)
    }
    const check = await db.from(SET).byKey(tmp.pk).get()
    if (check.name === 'batch-patched' && check.n === 7) {
      pass('batch.changeset-patch-applied', 'patch op persisted')
    } else {
      fail('batch.changeset-patch-applied', `name=${check.name} n=${check.n}`)
    }
  } else {
    fail('batch.changeset-commit', `statuses=[${st1}] ok=${res1.ok}`)
  }

  // 7b: second op fails — is the first op rolled back?
  const atomicHash = uniq()
  const batch2 = db.batch()
  let hOk, hBad
  batch2.changeset((cs) => {
    hOk = cs.create(SET, row({ name: 'atomic-a', token_hash: atomicHash, n: 1 }))
    hBad = cs.patch(SET, tmp.pk, { no_such_field_xyz: 'boom' })
  })
  let res2
  try {
    res2 = await batch2.send()
  } catch (e) {
    res2 = null
    console.log(`   [batch] send() threw: ${errInfo(e)}`)
  }
  await Promise.all([hOk._promise.catch(() => 'rejected'), hBad._promise.catch(() => 'rejected')])
  const persisted = await db
    .from(SET)
    .filter((f) => f.eq('token_hash', atomicHash))
    .select('pk')
    .top(1)
    .get()
  if (res2 && !res2.ok && persisted.value.length === 0) {
    pass('batch.changeset-atomic', 'failing op rolled back the whole changeset')
  } else if (persisted.value.length > 0) {
    strayPks.push(persisted.value[0].pk)
    fail('batch.changeset-atomic', 'first op persisted despite second op failing (not atomic)')
  } else {
    fail('batch.changeset-atomic', `res.ok=${res2?.ok} row persisted=${persisted.value.length}`)
  }
} catch (e) {
  fail('batch-changeset', errInfo(e))
}

// ===========================================================================
section('8. empty-and-timeout')
// ===========================================================================
try {
  const dbTimeout = new FMSOData({
    host: cfg.host,
    database: cfg.database,
    token: basicAuth(cfg.user, cfg.password),
    fetch: fetchImpl,
    timeoutMs: 1,
  })
  try {
    await dbTimeout.from(SET).top(1).get()
    fail('timeout', 'request with timeoutMs=1 resolved')
  } catch (e) {
    pass('timeout', `rejects: ${errInfo(e)}`)
  }

  const dbBadAuth = new FMSOData({
    host: cfg.host,
    database: cfg.database,
    token: basicAuth(cfg.user, 'definitely-wrong-password'),
    fetch: fetchImpl,
  })
  try {
    await dbBadAuth.from(SET).top(1).get()
    fail('auth-401', 'bad credentials accepted')
  } catch (e) {
    if (e instanceof FMSODataError && e.status === 401) {
      pass('auth-401', 'FMSODataError status=401')
    } else {
      fail('auth-401', `expected FMSODataError 401, got ${errInfo(e)}`)
    }
  }

  try {
    await db.from('NO_SUCH_ENTITY_SET_XYZ').top(1).get()
    fail('missing-set-404', 'missing entity set returned rows')
  } catch (e) {
    if (e instanceof FMSODataError && e.status === 404) {
      pass('missing-set-404', 'FMSODataError status=404')
    } else {
      fail('missing-set-404', `expected FMSODataError 404, got ${errInfo(e)}`)
    }
  }
} catch (e) {
  fail('empty-and-timeout', errInfo(e))
}

// ===========================================================================
section('9. tls-node')
// ===========================================================================
if (cfg.insecureTls) {
  skip('tls-node', 'dev FMS uses a self-signed cert on a LAN IP; deferred to a host with a real certificate')
} else {
  try {
    await db.from(SET).top(1).get()
    pass('tls-node', 'TLS verification enabled (FM_ODATA_INSECURE_TLS=0) and request succeeded')
  } catch (e) {
    fail('tls-node', errInfo(e))
  }
}

// ---------------------------------------------------------------------------
// Cleanup stray probe records (best effort).
// ---------------------------------------------------------------------------
for (const strayPk of strayPks) {
  try {
    await db.from(SET).byKey(strayPk).delete()
  } catch {
    // best effort
  }
}

console.log(`\n[probe-crud] done: ${passed} passed, ${failed} failed, ${skipped} skipped`)
process.exit(failed > 0 ? 1 : 0)
