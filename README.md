# Vishnu P V — Full-Stack Interactive Portfolio (`vishnupv-me`)

Includes:
- **All 12 Live Interactive Projects** from `vishnupv-me.github.io`: `VPGAMES Hub` (UNO, Ludo, Snake & Ladder, Truth or Dare, Cards), `TypeRush`, `Orbit Breaker`, `Memory Matrix`, `PulsePay` (cross-device per-user expense tracker), `SkyCast`, `BeatBox`, `SnapCard` (PNG card builder), `Audio Sphere`, `3D Cyber Cube`, `Gravity Ink`, and `Matrix Rain`.
- **Golden `VP` Logo Loading Screen** + **BCA Student About & Portrait Photo Card** (upload your real portrait photo & VP logo right inside `/me`).
- **v1 Style Skills & `%` Progress Bars** + **8 Premium Font Pairings** + **4 Built-in & Unlimited Custom Colour Patterns**.
- **VPI AI Assistant** (English / മലയാളം / Manglish) backed by `/api/ai/chat` (Gemini 2.5 Flash / Groq Llama 3.3) + synced FAQ accordion.
- **Smart Auto-Email Contact Form** with selectable topic options (`Website Building`, `App Development`, `3D / Web Game`, `Collaboration`, `UI/UX & Redesign`, `General Inquiry`), timeline/scope, Nodemailer Gmail SMTP, Web3Forms, and FormSubmit support.
- **Protected `/me` Admin Panel** (default fixed password: `vishnu@2026`).

## 1. Run Locally (Windows / Mac / Linux)
```bash
npm install
copy .env.example .env    # or cp .env.example .env
# Edit .env with your GEMINI_API_KEY (or GROQ_API_KEY) & Gmail App Password
npm start
```
- Portfolio: `http://localhost:3000`
- Admin Panel: `http://localhost:3000/me` (Default password: `vishnu@2026`)

## 2. Free 24/7 Cloud Deploy (Render + Supabase — Cross-Device Sync!)
1. **Free Permanent Database (Supabase):**
   - Create a free project at `https://supabase.com`
   - Open **SQL Editor** and run `supabase_schema.sql`
   - Copy `Project URL` (`SUPABASE_URL`) and `service_role` key (`SUPABASE_SERVICE_KEY`)
2. **Free Backend Host (Render.com):**
   - Upload this folder to a **private** GitHub repo
   - On `https://render.com` → **New → Web Service** (uses `render.yaml` automatically!)
   - Add environment variables: `ADMIN_PASSWORD`, `GEMINI_API_KEY`, `SMTP_USER`, `SMTP_PASS`, `CONTACT_TO_EMAIL`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`
   - Deploy! Now **PulsePay expenses** and **`/me` Admin edits** stay permanently synced across every phone & computer!
3. **Optional GitHub Pages Frontend (`vishnupv-me.github.io`):**
   - Upload `public/index.html`, `public/404.html`, and `public/me/index.html` to `vishnupv-me.github.io`
   - Open `https://vishnupv-me.github.io/me`, paste your Render URL inside **Backend & Password → Backend HTTPS URL**, and click **Save & Sync**!
