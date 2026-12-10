# Rollback Runbook

Emergency rollback procedures for SmartCut AI Background Remover.

## Rollback Principles

1. **Speed**: Frontend rollback < 2 minutes, Worker rollback < 5 minutes
2. **Safety**: Preserve user data, don't corrupt usage ledger
3. **Verification**: Confirm rollback worked before declaring success
4. **Communication**: Document what failed and why

---

## Rollback Decision Matrix

| Symptom | Severity | Rollback Type | Max Time |
|---------|----------|---------------|----------|
| Frontend JS error (non-payment) | High | Pages only | 2 min |
| Worker API errors (5xx) | Critical | Worker only | 5 min |
| Payment/webhook failures | Critical | Worker + DB | 10 min |
| Model assets 404 | High | R2 + Worker | 5 min |
| Database migration failure | Critical | Full (incl DB) | 15 min |
| Security incident | Critical | Full + secrets rotation | 30 min |

---

## Frontend Rollback (Pages)

### Quick Rollback (Previous Deployment)

```bash
# 1. List recent deployments
wrangler pages deployment list --project-name=remove-photo-bg --env production

# Output example:
# ID                    | ALIAS       | CREATED               | STATUS
# abc123...             | production  | 2026-01-15 10:00:00   | active
# def456...             | -           | 2026-01-15 09:30:00   | success

# 2. Promote previous known-good deployment
wrangler pages deployment promote def456... --project-name=remove-photo-bg --env production

# 3. Verify
curl -I https://smartcut-ai.com
# Should return 200 with previous version headers
```

### Full Frontend Rebuild & Deploy

```bash
# If previous deployment also broken, rebuild from known-good commit
git checkout <known-good-tag-or-commit>
npm ci
npm run build
wrangler pages deploy dist --project-name=remove-photo-bg --env production
```

---

## Worker Rollback

### Quick Rollback (Previous Version)

```bash
# 1. List deployed versions
wrangler versions list --env production

# Output example:
# VERSION    | CREATED               | STATUS
# 123        | 2026-01-15 10:00:00   | active
# 122        | 2026-01-15 09:30:00   | deployed

# 2. Rollback to previous version
wrangler rollback 122 --env production

# 3. Verify
curl https://your-worker.yourdomain.com/api/v1/health
```

### Full Worker Rebuild & Deploy

```bash
# If rollback not available, rebuild from known-good commit
git checkout <known-good-tag-or-commit>
npm ci
npm run build  # Also builds worker
wrangler deploy --env production
```

---

## Database Rollback

### Additive Migrations Only (Preferred)

All migrations should be **additive** (new tables/columns only). If so:

```bash
# No rollback needed - old code ignores new columns
# Just rollback Worker/Pages
```

### Destructive Migration Rollback (Emergency)

```bash
# 1. Stop Worker traffic (disable route or return 503)
# 2. Restore D1 from backup (if available)
wrangler d1 backup list remove-bg-db --env production
wrangler d1 backup restore remove-bg-db <backup-id> --env production

# 3. If no backup, manually revert:
wrangler d1 execute remove-bg-db --env production --command "
  -- Example: Drop column added in failed migration
  ALTER TABLE users DROP COLUMN new_column;
"

# 4. Deploy old Worker version
wrangler rollback <old-version> --env production
```

### Usage Ledger Protection

**NEVER** rollback `usage_ledger` or `webhook_events` tables - they are append-only audit trails.

If corruption suspected:
```bash
# 1. Stop all Workers
# 2. Audit recent entries
wrangler d1 execute remove-bg-db --env production --command "
  SELECT * FROM usage_ledger ORDER BY created_at DESC LIMIT 100;
"
# 3. If duplicates from rollback, mark them (don't delete)
wrangler d1 execute remove-bg-db --env production --command "
  UPDATE usage_ledger SET metadata = json_set(metadata, '$.rollback_duplicate', true)
  WHERE idempotency_key IN (SELECT idempotency_key FROM usage_ledger GROUP BY idempotency_key HAVING COUNT(*) > 1);
"
```

---

## R2 Asset Rollback

### Model Assets (Immutable)

Model assets are **immutable** - never delete or overwrite. Version via manifest.

```bash
# If new manifest points to bad assets:
# 1. Revert manifest.json in R2 to previous version
wrangler r2 object get model-assets/models-manifest.json --env production > manifest-bad.json
# Edit manifest-bad.json to previous version
wrangler r2 object put model-assets/models-manifest.json --file=manifest-bad.json --env production

# 2. Invalidate Cloudflare cache
curl -X POST "https://api.cloudflare.com/client/v4/zones/<zone_id>/purge_cache" \
  -H "Authorization: Bearer <CF_API_TOKEN>" \
  -d '{"files":["https://assets.smartcut-ai.com/models-manifest.json"]}'
```

### User Uploads/Results (Mutable)

```bash
# These can be deleted if corrupted
wrangler r2 object delete user-uploads/<key> --env production
wrangler r2 object delete user-results/<key> --env production
```

---

## PayPal/Webhook Rollback

### Webhook URL Change

```bash
# 1. Update webhook in PayPal Dashboard to old Worker URL
# 2. Or deploy old Worker version (handles same webhook URL)
wrangler rollback <old-version> --env production
```

### Secret Rotation (If Compromised)

```bash
# 1. Generate new PayPal credentials in PayPal Dashboard
# 2. Update Cloudflare secrets
wrangler secret put PAYPAL_CLIENT_ID --env production
wrangler secret put PAYPAL_CLIENT_SECRET --env production
wrangler secret put PAYPAL_WEBHOOK_ID --env production

# 3. Redeploy Worker
wrangler deploy --env production
```

---

## Full System Rollback (Nuclear Option)

**Use only when: security breach, data corruption, or complete system failure**

### Procedure

```bash
# 1. Enable maintenance mode (return 503 from Worker)
#    Edit worker-entry.ts: return new Response('Maintenance', {status: 503})
wrangler deploy --env production

# 2. Rollback Worker
wrangler rollback <last-known-good-version> --env production

# 3. Rollback Frontend
wrangler pages deployment promote <last-known-good-deployment> --project-name=remove-photo-bg --env production

# 4. If DB migration was destructive, restore from backup
wrangler d1 backup restore remove-bg-db <backup-id> --env production

# 5. Verify all health endpoints
curl https://smartcut-ai.com/api/v1/health
curl https://smartcut-ai.com/models-manifest.json

# 6. Disable maintenance mode
#    Revert worker-entry.ts change
wrangler deploy --env production
```

---

## Post-Rollback Checklist

- [ ] All health endpoints return 200
- [ ] Free model processes image
- [ ] Model manifest loads
- [ ] WASM loads from R2
- [ ] No 5xx errors in Worker logs (`wrangler tail`)
- [ ] D1 queries succeed
- [ ] R2 objects accessible
- [ ] PayPal webhook test passes (sandbox)
- [ ] Browser E2E smoke test passes (`npm run test:browser`)
- [ ] Document incident in `docs/incidents/INCIDENT_YYYY-MM-DD.md`

---

## Incident Documentation Template

Create `docs/incidents/INCIDENT_YYYY-MM-DD.md`:

```markdown
# Incident YYYY-MM-DD: <Brief Title>

## Summary
- **Duration:** X minutes
- **Impact:** <What failed>
- **Root Cause:** <Why it failed>
- **Resolution:** <What fixed it>

## Timeline
- HH:MM - Detection
- HH:MM - Rollback initiated
- HH:MM - Service restored
- HH:MM - Post-rollback verification

## Rollback Actions Taken
- [ ] Frontend rollback
- [ ] Worker rollback
- [ ] Database restore
- [ ] Secrets rotation

## Lessons Learned
- What to improve
- Tests to add
- Process changes

## Follow-up Tasks
- [ ] Add test for regression
- [ ] Update runbook
- [ ] Improve monitoring
```

---

## Contact Escalation

| Scenario | Contact | SLA |
|----------|---------|-----|
| Cloudflare outage | Cloudflare Enterprise Support | 15 min |
| PayPal webhook down | PayPal Developer Support | 1 hour |
| DNS/domain issue | Domain registrar support | 1 hour |
| Data loss | Cloudflare D1 Support | 1 hour |

---

## Version History

| Date | Version | Changes |
|------|---------|---------|
| 2026-01-15 | 1.0.0 | Initial rollback runbook |

---

*Test rollback procedures quarterly. Update after every incident.*