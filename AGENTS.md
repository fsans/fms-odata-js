# Development Workflow

## Branch Strategy

This repository follows a **feature branch workflow** with `development` as the integration branch:

```
feature/*  →  development  →  main
     (PR)        (PR)         (release)
```

### Branches

- **`main`** — Production-ready code. Only receives PRs from `development`.
- **`development`** — Integration branch for features. All work happens here first.
- **`feature/*`** — Individual feature/fix branches (create from `development`)

### Workflow

1. **Start work**: Create a feature branch from `development`
   ```bash
   git checkout development
   git pull origin development
   git checkout -b feature/my-feature
   ```

2. **Develop**: Make commits on your feature branch
   ```bash
   git add .
   git commit -m "feat: description"
   ```

3. **Push**: Push feature branch to origin
   ```bash
   git push -u origin feature/my-feature
   ```

4. **Create PR**: Open a Pull Request from `feature/my-feature` → `development`

5. **Review & Merge**: After review, merge to `development`

6. **Release**: When ready, create a PR from `development` → `main`

### Current Branch

You are currently on: **`development`**

All new work should:
1. Start from `development`
2. Use feature branches (not direct commits to `development`)
3. Go through Pull Request review

### Commit Message Format

Follow conventional commits:
- `feat:` — New feature
- `fix:` — Bug fix
- `docs:` — Documentation
- `test:` — Tests
- `refactor:` — Code refactoring
- `chore:` — Build/tooling

Example:
```
fix: comma encoding in OData query parameters

FileMaker Server rejects %2C in $select, $orderby.
Added odataEncode() helper to preserve literal commas.
```

### Pre-PR Checklist

- [ ] Tests pass: `npm test`
- [ ] Build succeeds: `npm run build`
- [ ] TypeScript compiles: `npx tsc --noEmit`
- [ ] CHANGELOG.md updated (if user-facing change)
- [ ] Version bumped (if releasing)
