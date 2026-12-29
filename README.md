# CM Save Editor 1.2

Edits saved games of **Championship Manager 01/02** and **CM 01/02 Bosman Edition**. For Windows, one exe, no installation. English, with Greek in the View menu.

## How To Use It

1. **Open a save** (Ctrl+O, or drop the .sav on the window). Compressed saves open too.
2. **Choose what to change.** The first page shows what you can do. For a person, type the name on the left and click it.
3. **Change a value** and press Enter. An orange dot marks what changed.
4. **Save** (Ctrl+S). Until then the file does not change, and the old save is kept in a `backups` folder beside it. Ctrl+Z takes a change back.

## What It Does

- **People:** details, nationalities, positions, CA and PA, all attributes as 1-20 (hidden ones too), contract and loan, unhappiness, likes and dislikes, fitness.
- **Clubs, nations, referees, competitions:** money, stadium, reputation, colours, rivals and more.
- **Many at once** (Custom Command): one command for a club, a nationality, a shortlist or everybody.
- **Injuries:** who is injured, heal one or all. It does not create injuries.
- **Suspensions:** who is suspended, for how long and why, remove them for one or all.
- **Check And Fix The Save:** links to things that do not exist, people missing from their club's list, repeats. One button fixes what can be fixed.
- **Shortlists** (.pls) as CM Scout writes them, and lists as CSV.

Only the bytes of the fields that changed are written, and the new file is read back and compared before it takes the place of the old one.

## Build

`npm ci`, `npm test`, `npm start`. Windows exe: `npm run package` (x64), `npm run package32` (x32), `npm run dist:win7` (Windows 7 / 8 / 8.1). Tests need a folder with saves: `CM_TEST_SAVES=<folder>`.

Electron and TypeScript, on the shared library cm0102-core (`src/cm0102-core`, a copy: do not edit it here). What changed in each version: [CHANGELOG.md](CHANGELOG.md).

## Credits

The layout follows the classic save editor of Graeme Kelly. The format of the save comes from the `schema.json` of the CM 01/02 Bosman Edition (maxevans60), used with permission. How the game keeps suspensions: Bosman Edition and CM0102-Rust (Lucas Pacheco). MIT licence. © 2026 Executor21
