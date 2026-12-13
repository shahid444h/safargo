# SafarGo — Simply, Tap. Book. Go.

Cross-platform passenger bus booking app (**Android & iOS** via React Native + Expo) backed by a **Node.js + Express + TypeScript** API designed to also power the upcoming Bus Operator Dashboard and Admin Dashboard.

## Structure

- `backend/` — Live departure search & filters, 5-minute temporary seat reservations with automatic expiry sweep, round-trip & one-way bookings, QR ticket payloads & driver check-in verification, cancellation refunds, loyalty points/rewards, reviews, notifications, and support tickets.
- `mobile/` — Expo React Native TypeScript app for Android & iOS.

## Run Locally

### 1. Start the Backend API (port 4000)

```powershell
cd backend
npm run dev
```

Run tests:

```powershell
cd backend
npm test
```

### 2. Start the Mobile App (Android & iOS)

```powershell
cd mobile
npx expo start
```

- Scan the QR code with **Expo Go** on Android or iOS (same Wi-Fi network — the app automatically resolves your machine's LAN IP to reach `:4000/api`), or press `a` for Android Emulator / `w` for Web preview.
