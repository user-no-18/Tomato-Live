# Backend

## Mock payment webhook

The payment flow is mock-only; it does not collect card data or move real money.
Configure `PAYMENT_WEBHOOK_SECRET` to the webhook secret required by the problem
statement, and configure `SUPABASE_SECRET_KEY` only in the backend environment.
Never expose the Supabase secret key to a browser or commit either secret.

After creating a pending order, send a signed mock success event with:

```powershell
npm run mock:payment -- <order-id> <amount> [event-id]
```

Omit `event-id` for a new event. Reuse the same event ID to simulate a webhook
retry; the database should acknowledge it as a duplicate without processing
payment again. The amount must match the order total. Payment success changes
the payment state, not the order status; restaurant acceptance remains a
separate transition.
