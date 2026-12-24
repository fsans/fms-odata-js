import { describe, expect, it, vi } from 'vitest'
import { FMSOData } from '../../src/client.js'
import { quoteName } from '../../src/url.js'

const BASE = 'https://fms.example.com/fmi/odata/v4/Invoices'

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

function makeClient(fetchMock = vi.fn()): FMSOData {
  return new FMSOData({
    host: 'https://fms.example.com',
    database: 'Invoices',
    token: 'abc',
    fetch: fetchMock as unknown as typeof globalThis.fetch,
  })
}

function metadataClient(version: string): FMSOData {
  const xml = `<edmx:Edmx xmlns:edmx="x"><edmx:DataServices><Schema Namespace="n">
    <Annotation Term="Org.OData.Core.V1.ProductVersion" String="${version}"/>
  </Schema></edmx:DataServices></edmx:Edmx>`
  return makeClient(vi.fn().mockResolvedValue(new Response(xml, { status: 200 })))
}

const applyOf = (url: string) => decodeURIComponent(url.split('$apply=')[1]!)

describe('exact-release gates', () => {
  it('separates 26.1.0 from 26.1.1', async () => {
    expect(await metadataClient('26.1.0').hasFeatureRelease('applyCount')).toBe(false)
    expect(await metadataClient('26.1.1').hasFeatureRelease('applyCount')).toBe(true)
  })
})

describe('$apply', () => {
  const db = makeClient()

  it('builds $count aggregates without a field', () => {
    const q = db.from('orders').aggregate([{ function: '$count', alias: 'Total' }])
    expect(applyOf(q.toURL())).toBe('aggregate($count as Total)')
    expect(q.toURL()).toContain('$apply=aggregate($count%20as%20Total)')
  })

  it('quotes names containing spaces or non-ASCII characters', () => {
    const q = db.from('orders').groupBy(
      ['Product ID', '"Quoted Already"', 'Region'],
      [{ field: 'Line Total', function: 'sum', alias: 'Total' }],
    )
    expect(applyOf(q.toURL())).toBe(
      'groupby(("Product ID","Quoted Already",Region),aggregate("Line Total" with sum as Total))',
    )
    expect(quoteName('位置')).toBe('"位置"')
  })

  it('chains transformations', () => {
    const q = db.from('orders').applyChain([
      { type: 'filter', filter: 'Total gt 100' },
      {
        type: 'groupby',
        expression: { fields: ['Product ID'], aggregate: [{ function: '$count', alias: 'N' }] },
      },
      { type: 'orderby', orderby: [{ field: 'N', direction: 'desc' }] },
      { type: 'top', count: 5 },
    ])
    expect(applyOf(q.toURL())).toBe(
      'filter(Total gt 100)/groupby(("Product ID"),aggregate($count as N))/orderby(N desc)/top(5)',
    )
  })

  it('rejects an empty chain', () => {
    expect(() => db.from('orders').applyChain([])).toThrow(/at least one/)
  })
})

describe('nested $expand and counts', () => {
  it('serializes $count and nested $expand with literal syntax characters', () => {
    const url = makeClient()
      .from('orders')
      .expand('Lines', (q) => q.count().expand('Product'))
      .toURL()
    expect(url).toContain('$expand=Lines($expand=Product;$count=true)')
  })

  it('passes <navigation>@count and <alias>@type through', async () => {
    const row = { 'Lines@count': 3, Lines: [], 'Total@type': 'Decimal' }
    const db = makeClient(vi.fn().mockResolvedValue(jsonResponse({ value: [row] })))
    expect((await db.from('orders').get()).value[0]).toEqual(row)
  })
})

describe('Webhook.DeleteAll', () => {
  it('requires confirm: true', async () => {
    const fetchMock = vi.fn()
    await expect(makeClient(fetchMock).webhooks().deleteAll({} as never)).rejects.toThrow(/confirm/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('POSTs without a body', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}))
    await makeClient(fetchMock).deleteAllWebhooks({ confirm: true })
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe(`${BASE}/Webhook.DeleteAll`)
    expect((init as RequestInit).method).toBe('POST')
    expect((init as RequestInit).body).toBeUndefined()
  })
})

describe('empty JSON body', () => {
  // Observed on FMS 26.1.1: 200, content-type application/json, no body
  it('resolves to undefined for Webhook.DeleteAll', async () => {
    const res = new Response('', { status: 200, headers: { 'content-type': 'application/json' } })
    const db = makeClient(vi.fn().mockResolvedValue(res))
    await expect(db.deleteAllWebhooks({ confirm: true })).resolves.toBeUndefined()
  })
})
