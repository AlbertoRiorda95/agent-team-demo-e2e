# Software documentation

Written by the writer agent (`docs/roles/writer.md`), with the `/document`
skill or a task for the `writer` role. The designer's specs are in
`docs/design/` and are not copied here; the API contract is in `docs/api/`.

## Documents

- [icd.md](icd.md): the interfaces between the system's parts and with the outside, for integrators.

The API reference is built by the CI as the `reference-docs` artifact.

## Wanted documents

- design-document.md
- icd.md
- user-manual.md
- install-and-operate.md
- api.md

## Generated reference

The reference generated from the code (functions, classes, endpoints) is not
committed: the CI builds it on every change (artifact `reference-docs`).
