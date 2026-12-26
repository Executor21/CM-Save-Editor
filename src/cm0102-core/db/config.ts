/*
 * Switches that an app sets once at its start, for the few places where the apps behave differently on purpose
 * (every default is the behaviour of CM Database Tool; CM Database Builder sets them in its main process).
 */
export const CONFIG = {
  /** blank database: keep the latest season of every competition's history (not an empty file) and recompute wrong counters (Database Builder) */
  blankKeepsLastSeason: false,
  /** the name the ORIGINAL cm0102.exe looks for, of a record that the app renamed together with the exe (Database Builder). The checks and the
   *  fixed league sizes go by the original name, so a renamed league keeps its rules. Default: the name itself. */
  originalName: (kind: string, name: string): string => { void kind; return name; },
  /** the year in which the game of this database starts: ages, the U21 rule and the last sensible year of a history count from it (Time Machine in Database Builder). */
  startYear: 2001,
  /** clubs that the league code needs in a division (original name), when its size was changed (League Sizes in Database Builder). Default: the number of the original game. */
  divisionClubs: (name: string, normal: number): number => { void name; return normal; },
};
