export const WORKSPACE_GUIDE_MARKDOWN = `# AutoGradeQuiz Workspace Folder Guide

AutoGradeQuiz does not store student data on a server. It does not autosave files to your computer. Your classes, rosters, quizzes, and grades stay in your workspace folder. The app writes data only when you select **Save to folder** (Chrome or Edge) or **Save workspace.json** (Firefox or Safari).

## Recommended Folder Structure

Create one folder per school term or course on your computer, cloud drive, or USB drive:

\`\`\`text
AutoGradeQuiz/
  2026-Term-1/
    workspace.json              <- Saved by "Save to folder" or "Save workspace.json"
    aligned/
      <paper-id>.jpg            <- Aligned scan previews for offline review (Chrome/Edge)
    README.md                   <- This guide
    rosters/
      grade-10-roster.csv       <- Optional CSV imported into Students
    scans/
      unit-3-biology/           <- Original scanned PNG or JPEG sheets
    grades/
      unit-3-biology-grades.csv <- Exported gradebook CSV
\`\`\`

## Daily Workflow

1. Open or create a workspace folder.
   - On Chrome or Edge, select **Open folder** and pick an empty folder, an existing workspace folder (\`workspace.json\`), or a legacy multi-file folder (\`folder.json\` and \`quizzes/\`).
   - On Firefox or Safari, select **Open folder** to open an existing workspace folder or legacy folder, or select **Create new workspace** to start fresh.
2. Add classes, students, and quizzes.
   - Import a student roster from CSV on the **Students** page, or add students manually.
   - Create a quiz, download and print the blank A4 PDF answer sheet, and set the answer key.
3. Scan and review papers.
   - Upload scanned PNG or JPEG answer sheets. The optical reader reads bubbles and header text in memory and discards the image immediately.
   - Resolve flagged bubbles in **Review papers**.
4. Save your workspace.
   - On Chrome or Edge, select **Save to folder** in the sidebar. The app writes \`workspace.json\`, new or updated \`aligned/<paper-id>.jpg\` files, and \`README.md\`. Other folders such as \`rosters/\`, \`scans/\`, and \`grades/\` stay untouched.
   - On Firefox or Safari, select **Save workspace.json** in the sidebar. Move the downloaded \`workspace.json\` file into your workspace folder.
   - Select **Export grades** on a quiz to download a gradebook CSV at any time.

## Notes

- **No autosave:** Closing or refreshing the browser tab clears the in-memory session. The browser warns you if you have unsaved changes.
- **Offline review:** After you open a workspace folder, you can view grades, inspect aligned scan overlays, run item analysis, and export CSV files without the optical reader server. You only need the optical reader server online when you upload new scan images.
`;
