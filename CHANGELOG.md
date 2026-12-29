# Changelog — CM Save Editor

## 1.2
- **Referees:** the three attributes that were shown as Unknown 38, Unknown 39 and Unknown 42 have their names now: Important Matches, Pressure and Timekeeping. The values and the places in the save are the same as before.

## 1.1
- **New: Suspensions** (List > Suspensions, F9). Everyone who is suspended, how much is left, where it counts and why. Remove one, or all of a club or of the save. Also on a player's Playing Condition page and in Custom Command. It does what the game does when it accepts an appeal: the player can play at once. His cards stay, so the next one can bring a new suspension.
- **Fix: Heal Injury** wrote 2 of the 4 bytes of the player's injury number (versions 0.5 to 1.0). The game put it right by itself on the next day, so saves that were healed before need nothing. Now all 4 bytes are written.
- If the suspensions of a save cannot be read with certainty, they are not shown and not changed.
- Tested in the game's own code (Bosman Edition 0.8.15): three saves, two of them in mid-season with 71 and 83 suspended players, loaded with all suspensions removed and all injuries healed, played on for 3 and 4 days and saved again without an error. None of the old suspensions came back. Not tested on Windows.

## 1.0
- **Check And Fix The Save** (it was Validate): one simple window. It says in plain words what is broken, how many, and what happens to it. One button fixes everything that can be fixed, Ctrl+Z takes it back, and nothing is written until you press Save. If all is well, it says so in one line.
- **New: broken links.** The check now goes through every link of the save (names, nations, clubs, stadiums, cities, colours, divisions, referees, awards, competition history, contracts, finances) and finds the ones that lead to something that does not exist, or to a national team where a club belongs. "Show Them" lists them; click a name to open it. Links that a record can do without are emptied. The others, such as the nation of a person, are only shown.
- It also recognises a game whose database was damaged by a deletion in CM Database Builder 2.9 or older (cities of referees, second stadiums). That cannot be repaired inside a save, so it is only reported.
- **New first page.** After you open a save, it shows what you can change and how, with a button for each.
- Unsaved Changes shows the name of a person or club in the lists of a club, not a number.
- Works with saves of CM 01/02 and of the Bosman Edition. Built on cm0102-core 2.7: the list of links is the one that CM Database Tool uses.
- Tested in the game's own code (Bosman Edition 0.8.15): a save with broken links stopped with "Database..cpp 6390" when it was loaded. After the fix it loaded, played on for 5 days and saved again. Not tested on Windows.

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

