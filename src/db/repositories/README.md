# Repositories

The only code that queries the database. Services call these functions; nothing else imports a model to query it.

Rules every file here follows:

- **Database only.** No logging, no HTTP errors. A failure goes up to the service, which logs and handles it.
- **Tenant isolation.** Every lookup a tenant can reach filters by `user_id`, so a tenant never reaches another tenant's rows.
  A function without `user_id` says in its comment who must check ownership first.
- **Named columns.** Every query lists the columns it needs (`attributes: [...] satisfies Columns<Model>`); no row is read whole without a reason.
- **Paranoid models.** Soft-deleted rows are never returned unless a query says `paranoid: false`, and `destroy()` only sets `deleted_at`.
- **Time comes from the caller** (`now`) wherever it decides what a query matches, so one operation uses one clock and tests can set it.
- **Sequelize APIs only**, no SQL text (`fn`/`col` are fine: Sequelize quotes the identifiers).
