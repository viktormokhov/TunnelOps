# TunnelOps admin E2E (Playwright)

Против живого стенда с React UI (`http://127.0.0.1:8088` или `TUNNELOPS_E2E_BASE`).

```bash
cd admin/web
npm run test:e2e:install
TUNNELOPS_E2E_PASSWORD='…' npm run test:e2e
```

Не блокирует PR: без пароля auth/smoke/gates пропускаются. Clients-фикстуры — только с `TUNNELOPS_E2E_CLIENTS=1`.
