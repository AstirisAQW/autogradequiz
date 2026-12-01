# AutoGradeQuiz

AutoGradeQuiz grades multiple-choice A4 answer sheets (`20`, `50`, or `100` questions) from scanned or photographed pages. A stateless Python optical reader aligns skewed pages, measures bubble ink, and reads header fields (`Name`, `Date`, `Class`, `Student ID`) with RapidOCR. The backend never stores or logs images or student text. The browser handles all scoring, roster matching, review, analytics, and local workspace folder storage with zero autosave.

> **Project Status:** Active prototype verified on synthetic and distorted sheets (`70` backend tests in `backend/tests/`, `72` frontend unit and seam tests in `frontend/tests/`). Bubble thresholds are not yet calibrated on real phone photos under uneven lighting.

## Features

- **User-owned local workspace folders:** Open an existing workspace folder or a legacy multi-file folder in Chrome, Edge, Firefox, or Safari. On Chrome and Edge, select **Save to folder** to write `workspace.json`, new or updated `aligned/<paper-id>.jpg` files, and `README.md` to disk. On Firefox and Safari, select **Save workspace.json** to download an updated `workspace.json` with embedded scan previews. The browser warns you before you close a tab with unsaved changes.
- **Stateless RapidOCR optical reader:** Aligns rotated and skewed A4 scans with corner fiducials and mid-edge markers. Returns raw bubble ink measurements and states (`filled`, `blank`, `ambiguous`, `multiple`). Reads handwritten and printed header boxes with per-field confidence via `rapidocr` and `onnxruntime`. No system Tesseract install is required.
- **Printable A4 templates:** Download `300 DPI` PDFs (`20`, `50`, or `100` questions, choices `A` to `E`) with a `Key Version: A B C D` strip and header boxes.
- **Multi-version keys and custom scoring in TypeScript:** Configure up to 4 key versions (`A` to `D`), point weights, multi-choice answers (`A+B`), alternate partial-credit choices, negative wrong-attempt penalties, and topic tags. You can also scan a filled master sheet.
- **Review queue, analytics, and CSV export:** Resolve flagged bubbles in `/review`, even when the optical reader is offline. Link papers to CSV-imported student rosters. View score statistics, item analysis, and tag reports. Export UTF-8 BOM gradebook CSV files.

## Tech Stack

| Layer | Technology | Role |
| --- | --- | --- |
| **Backend (`backend/`)** | Python 3.13+, `FastAPI`, `Uvicorn`, `Pydantic`, `OpenCV`, `NumPy`, `RapidOCR`, `ONNX Runtime` | Stateless optical reader (`/read-sheet`, `/scan-key`) and versioned template assets (`/templates*`) |
| **Frontend (`frontend/`)** | Node.js 22.6+, `Next.js 16`, `React 19`, `TypeScript`, `Tailwind CSS 4` | In-memory workspace, scoring, roster, review queue, analytics, CSV export, and local folder storage |
| **Verification** | `pytest`, `Ruff`, `node --test`, `tsc`, `ESLint` | Golden optical vectors, OpenAPI to TS contract drift check, Clean Architecture seam tests |

---

## Part 1: Backend (`backend/`)

### Requirements
- **Python 3.13+**. RapidOCR ONNX models download on the first run. No system Tesseract binary is required.

### Setup and Run (Windows PowerShell)

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\activate
python -m pip install -e ".[dev]"
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

- Optical reader API: `http://127.0.0.1:8000`
- Interactive OpenAPI docs: `http://127.0.0.1:8000/docs`

### Backend Endpoints and Environment Variables

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/health` | Health check (`{"status": "ok"}`) |
| `GET` | `/templates` | List available templates with `template_version` and PDF filename |
| `GET` | `/templates/{template_id}` | Download printable A4 PDF (`20q_a4`, `50q_a4`, `100q_a4`) |
| `GET` | `/templates/{template_id}/spec` | Get versioned template geometry JSON |
| `POST` | `/read-sheet?template_id=...` | Align scan, measure bubbles, and read key version and headers (stateless, no storage or logging) |
| `POST` | `/scan-key?template_id=...` | Extract answer key choices from a filled master sheet image |

| Variable | Default | Description |
| --- | --- | --- |
| `AUTOGRADE_DATA_DIR` | `backend/data` | Bundled template assets and synthetic CLI output root |
| `AUTOGRADE_CORS_ORIGINS` | `http://localhost:3000,http://127.0.0.1:3000` | Comma-separated allowed browser origins |
| `AUTOGRADE_MAX_CONCURRENT_SCANS` | `2` | Maximum concurrent `/read-sheet` and `/scan-key` workers per backend process |
| `AUTOGRADE_MAX_IMAGE_PIXELS` | `25000000` | Maximum decoded image area (`width × height`) before returning `422` |

### Backend Scripts and Checks

```powershell
cd backend
.\.venv\Scripts\python.exe -m scripts.generate_templates
.\.venv\Scripts\python.exe -m scripts.export_openapi_ts
.\.venv\Scripts\ruff.exe check .
.\.venv\Scripts\python.exe -m pytest -q
```

---

## Part 2: Frontend (`frontend/`)

### Requirements
- **Node.js 22.6+** and `npm`.

### Setup and Run

```powershell
cd frontend
npm install
npm run dev
```

- Web UI: `http://localhost:3000`
- Set `NEXT_PUBLIC_API_URL` (default `http://127.0.0.1:8000`) to point at your optical reader backend.

### Frontend Checks

```powershell
cd frontend
npm test
npx tsc --noEmit
npx eslint src/ tests/
npm run build
```

---

## Project Layout

```text
backend/
  app/
    domain/            Exceptions, Pydantic contract models, versioned A4 template geometry
    scanner/           Fiducial alignment, normalized-ink bubble classifier, header cropper, read_sheet
    adapters/          RapidOCR lazy singleton adapter, OpenCV sheet renderer, FastAPI HTTP router
    config.py          Reader settings (data dir, CORS origins, scan concurrency, pixel cap)
    main.py            FastAPI app, upload size guard, CORS middleware, exception handlers
  data/templates/      Committed printable A4 PDF, PNG, and versioned JSON template specs
  scripts/             Template generator, synthetic sheet generator, OpenAPI to TS contract exporter
  tests/               70 pytest tests (golden read vectors, RapidOCR, HTTP endpoints, seam and contract checks)
frontend/
  src/
    lib/
      domain/          Pure TS entities, scoring, key-version, roster rules, geometry, generated readerContract.ts
      adapters/        Stateless optical reader HTTP client, folder adapter, bundle validator, download helper
      features/        Framework-free vertical modules: workspace, grading, review-queue, answer-key,
                       item-analysis, quiz-statistics, tag-report, csv-export, roster
    hooks/             React state hooks bridging UI components to src/lib/
    components/        AppShell, FolderGate, FolderSwitcher, WorkspaceGuideDialog, quiz/, review/, roster/, ui/
    app/               Next.js App Router pages (/, /classes, /students, /quizzes/[id], /review)
  tests/               72 node:test unit, integration, folder round-trip, and Clean Architecture seam tests
```

## Known Limitations

- **Hosting size and cold starts:** OpenCV, NumPy, ONNX Runtime, and RapidOCR models exceed typical serverless function limits. Deploy `backend/` on a small container host such as Render, Fly.io, Railway, or Hugging Face Spaces. Free tiers that sleep have a slow first scan while the OCR model loads into memory.
- **No autosave:** A browser tab crash loses changes made after the last manual save.
- **Real-world photo lighting and cursive handwriting:** Bubble thresholds are verified on synthetic distorted sheets, not on uneven phone lighting. RapidOCR works best on printed or neat block handwriting in header boxes.
