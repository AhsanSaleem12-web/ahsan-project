# LA VER'nO — Database

This folder contains the MySQL 8 database schema and seed data for LA VER'nO, separated from the Express backend (`/backend`) and Next.js frontend (`/src`).

## Files

- `schema.sql` — Drops and recreates all 16 tables matching the project ERD (`CUSTOMER`, `ADDRESS`, `CATEGORY`, `PRODUCT`, `REVIEW`, `CART`, `CART_ITEM`, `ORDERS`, `ORDER_ITEM`, `PAYMENT`, `SHIPMENT`, `CARRIER`, `WAREHOUSE`, `INVENTORY`, `SUPPLIER`, `PRODUCT_SUPPLIER`), including `CHECK`, `UNIQUE`, and foreign key constraints.
- `seed.sql` — Opening master data (categories, products, warehouses, opening inventory, suppliers, carriers, and customers).

## How It Links to the Backend

The backend (`/backend`) connects to MySQL using `backend/src/db.js` (configured via `backend/.env`) and loads `database/schema.sql` and `database/seed.sql` via:

```powershell
cd backend
npm run db:init   # creates database (if missing) + runs database/schema.sql & database/seed.sql
npm run setup     # runs db:init + plays demo orders through the API
npm run verify    # verifies database integrity & API consistency
```
