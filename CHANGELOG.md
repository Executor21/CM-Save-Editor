# Changelog — CM Save Editor

## 0.9
- **Every list opens whole, with a scroll bar.** Players/Staff shows everybody in the save from A to Z as soon as it opens; typing (one letter is enough) narrows the list. Before, it was empty until two letters were typed and stopped at 300 people.
- Clubs is not cut at 2,000 any more. The windows that choose a person or a club also show the whole list (they asked for two letters, or stopped at 400).
- Export To CSV and Save The List As .pls write everybody in the list on the left, so choose or type first when you want only some of them.

## 0.8
- **Fix:** opening or closing a save clears the shortlist, the Custom Command scope and the club of the Injuries window: they pointed to people of the save that was open before.
- **Fix, Unsaved Changes:** a cured injury names the right person and the injury; a competition opens on its own page (award, club or nation).
- **Fix:** the schema line of the save stays after saving.
- Drag and drop also works in the Windows 7 build. Built on cm0102-core 1.4.

## 0.7
- No change for users: built on cm0102-core 1.3 (shared library; the code this app uses from it is unchanged). Checked: every cell of every column and every saved byte are the same as in 0.6.

## 0.6
- **Shared library.** The save and database reader (`src/cm0102-core`) is now a copy of cm0102-core 1.1 instead of a copy of 0.2; the app has no code of its own for it any more. No change for you: same files read and written (an unchanged save is written back byte for byte). Rounded version number (0.6).

## 0.5
- **Places Per Club in Validate.** Limits from the game: squad 50, coaches 5, scouts 7, physios 3, directors 3, chairman / manager / assistant 1. A person with a club job who is in no place of the right list ("no place", which can stop the game) is put into a free place of that list; if the list is full he is only reported, and nobody is added beyond a limit. The same player twice in one list is emptied (as before); a player in the squad lists of two clubs is only reported.
- Tested on a CM 01/02 save, not in the game.

## 0.4
- **Windows 7 / 8 / 8.1 builds** (Electron 22, the last version that runs there): `... Win7 x64.exe` and `... Win7 x32.exe` next to the normal ones. Same program and version; build them with `npm run dist:win7`.
- **English is the default language** (Greek: View > Ελληνικά).
- **One look for all the tools.** The same About window everywhere (name, version, short description, free and open source note with a link to the repository, and `© 2026 Executor21` last). Every label, button and heading starts each word with a capital letter, menus included.
- Rounded version number (0.4).

## 0.3.1

- **Register for Europe** (Custom Command «Εγγραφή ομάδας στην Ευρώπη», και «Διαγραφή ομάδας από την Ευρώπη»): στο staff record το
  byte +0x6d (`b6d` του schema) είναι η ευρωπαϊκή εγγραφή. Από το cm0102.exe 3.9.68: `EUROPE_RULES::get_ineligibility_code` 0x5832e0
  δίνει «μπορεί να παίξει» μόνο όταν είναι 2, ο `SQUAD_MANAGER::select_euro_registered_players` 0x85aae0 βάζει 2 στους επιλεγμένους
  (1 / 4 = εκκρεμή σήματα που γίνονται 2 ή 0) και αγνοεί όσους έχουν τα bits 0x18 (cup-tied / δανεικοί), ενώ το
  `process_euro_registration` 0x85a9b0 το μηδενίζει σε όλους στην αρχή κάθε σεζόν. Η εντολή βάζει 2 στους παίκτες του πεδίου
  (όχι σε cup-tied), η διαγραφή 0. Στο Staff Details υπάρχει και το κουτάκι «Euro Registered?» για έναν παίκτη.
  Στα saves δοκιμής (πριν την εγγραφή του Αυγούστου) είναι παντού 0.
- **Train willing** (Custom Command «Όλοι προπονούνται πρόθυμα»): καθαρίζει το bit 1 («έχασε προπόνηση») στο byte της κατάστασης του
  awol.dat (ένα byte ανά staff id, AWOL::has_missed_training 0x418ff0 / clear_missed_training 0x4197c0). Το bit 0 (AWOL) μένει.
  ΠΡΟΣΟΧΗ: ο συσχετισμός με την εντολή του Kelly είναι συμπέρασμα (το κείμενο των μηνυμάτων του παιχνιδιού «indicated a willingness to
  play for the club again» / «report for training today»), όχι δοκιμή στο παιχνίδι. Η εγγραφή στη λίστα «έχασε προπόνηση» του
  awol.dat δεν σβήνεται (ο γραμμή 13 bytes δεν έχει επιβεβαιωμένη δομή).

## 0.3.0

- Πάνω στο cm0102-core 0.2.0 (αντί 0.1.1).
- **Τραυματίες**: παράθυρο Λίστα > Τραυματίες (F7) με όλους τους τραυματίες (ανά σύλλογο), όνομα τραυματισμού, μέρες μέχρι
  προπόνηση / πλήρη φυσική κατάσταση, Θεραπεία ενός ή όλων. Στο Playing Condition φαίνεται ο τραυματισμός και υπάρχει κουμπί
  Θεραπεία. Custom Command «Θεραπεία τραυματισμών». Η θεραπεία κάνει τη θέση της λίστας τραυματισμών ελεύθερη (type 0xff) και
  βάζει -1 στο record του παίκτη (όπως Injury::end_player_injury). Νέους τραυματισμούς δεν δημιουργεί.
  Τα ονόματα: τα ids του schema.json (text_files, injuries). Ids που δεν έχουν όνομα εκεί δείχνουν «Injury N».
- **Matches played / missed in a row** (Playing Condition): bytes +0x3f / +0x3e του κύριου συμβολαίου (από τον κώδικα
  CONTRACT_MANAGER::update_after_match 0x4ca6d0 και τα saves). Συμπέρασμα, όχι δοκιμή στο παιχνίδι.
- **Δυσαρέσκεια συλλόγου**: στο Edit Club, λίστα όσων έχουν ικανοποίηση < 0, παράπονα ή αίτημα μεταγραφής, και κουμπί για όλο τον σύλλογο.
- **Shortlist (.pls)**: Εργαλεία > Άνοιγμα shortlist (.pls) (η λίστα εμφανίζεται αριστερά, Shortlist), Αποθήκευση λίστας ως .pls
  (από ό,τι φαίνεται αριστερά), Το τρέχον πρόσωπο στη shortlist. Το Custom Command μπορεί να τρέξει στη shortlist. Το αρχείο
  είναι byte για byte ό,τι γράφει το CM Scout (με το PLSFixer).

## 0.2.2

- Terminate Contract (ένας παίκτης, όλο το ρόστερ, Custom Command): λήξη την επόμενη μέρα από την ημερομηνία του save
  και leaving on Bosman.
- Ημερομηνίες σε τρία κουτάκια μέρα / μήνας / έτος (όχι το date picker των Windows).

## 0.2.1: διάταξη σαν τους κλασικούς save editors του CM 01/02

- Λίστα αριστερά (Παίκτες/προσωπικό ή Σύλλογοι → Squad & Staff List), αναζήτηση κάτω.
- Καρτέλες: Staff Details, Attributes 1 (Player / Non-Player / Playing Condition), Attributes 2 (Preferences, mental),
  Contract (Contract Details / Unhappiness / Loan Contract), Referees, Competitions. Edit Club / Edit Nation ως παράθυρα.
- Custom Command (Ctrl+B) με επιλογές: μόνο πρώτη ομάδα, μόνο το τρέχον πρόσωπο, και το προσωπικό.
- Validate (club.dat, nat_club.dat, Preferences.dat), αντιγραφή/επικόλληση attributes, export CSV.
- Στο save, 8 attributes του προσωπικού (Coaching, Coaching GKs, Judging Ability, Judging Potential, Man Management,
  Motivating, Physiotherapy, Tactics) είναι σε σχέση με το CA (s8), όπως 18 των παικτών (cm0102.exe 0x544410).

## 0.1.1: διάταξη τύπου «κλασικού» editor

- Μενού πάνω: Αρχείο, Επεξεργασία, Προβολή, Εργαλεία, Βοήθεια (με συντομεύσεις).
- Μόνιμη λίστα αριστερά: Πρόσωπα (F2), Σύλλογοι (F3: χώρα → σύλλογος, η λίστα γεμίζει με παίκτες και προσωπικό),
  Έθνη (F4), Διαιτητές (F5), Διοργανώσεις (F6). Έθνη, διαιτητές, διοργανώσεις: μόνο προβολή μέχρι τη Φάση 2.
- Κουμπιά Edit Club / Edit Nation / Εθνική ομάδα πάνω από το πρόσωπο, Edit Nation στον σύλλογο.
- Γραμμή κατάστασης κάτω με αρχείο, ημερομηνία, αλλαγές και Αποθήκευση. Βοήθεια (F1).

