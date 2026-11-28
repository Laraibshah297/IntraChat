# Contributing to IntraChat

Thank you for your interest in contributing to IntraChat!

## Local Development Setup

1. Ensure you have **Node.js 20+** installed.
2. Clone the repository and install dependencies:
   ```bash
   cp .env.example .env
   npm install
   ```
3. Start the hot-reloading development server:
   ```bash
   npm run dev
   ```
4. Open `http://localhost:3000` and sign in with the seeded admin credentials printed in your console.

## Quality Checks

Before submitting a pull request, run syntax checks and the automated test suite:

```bash
npm run check
npm test
```

## Coding Guidelines

- Keep zero-build simplicity: backend uses standard ES Modules (`"type": "module"`) and frontend uses clean vanilla ES Modules without heavy bundler overhead.
- Validate all API inputs with `zod` and use parameterized SQL exclusively.
- Add integration tests in `test/api.test.js` for any new API endpoint or security boundary.
- Update `docs/API.md` and `CHANGELOG.md` when introducing user-facing changes.
