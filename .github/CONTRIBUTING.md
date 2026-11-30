# Contributing

Issues and pull requests are welcome: bugs, features and translations.

## Branches

Work from **`dev`** and open pull requests **into `dev`**. `main` holds only
published releases and has no tests or scripts.

## Run it

    go run .

Set `PORT` and `NEXTDASH_DATA_DIR` to keep a test copy away from your own data.

## Test

    go test ./...
    npm ci
    npm run lint
    npx playwright install
    npx playwright test tests/<the-spec-you-touched>.spec.js

The full browser suite is long; CI runs it for you. After a change under
`static/`, run `go generate ./...`.

## Text and translations

The interface is in English, Dutch, German, French, Spanish and Chinese
(`locales/`). A new string needs its key in `en.json`; if you cannot translate
the others, say so in the pull request. `npm run validate:locale-parity` and
`npm run validate:locale-referenced` show what is missing.

## Changes

Add a line under `## Unreleased` in `CHANGELOG.md`. Keep a pull request to one
subject.

Security problems go to [SECURITY.md](SECURITY.md), not to the issue tracker.
