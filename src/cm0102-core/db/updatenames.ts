// The names CM0102Patcher 2.33 ("Update names", NamePatcher.cs) gives to the competitions and awards of the CM0102 database:
// [name the original cm0102.exe 3.9.68 looks for, new name]. Saturn Patch databases and the March 2018 and later updates use
// the new names. A competition or award that has the new name is the same thing as the one the exe looks for, so Adapt To CM0102
// renames it back instead of adding an empty row (an empty "UEFA Cup" stops a new game with eur_super_cup..cpp 213).
export const UPDATE_NAMES: { comp: [string, string][]; award: [string, string][] } = {
"comp": [
[
"European Football Championship",
"UEFA European Championship"
],
[
"European Championship Qualifying",
"UEFA European Championship Qualifying"
],
[
"Copa America",
"Copa América"
],
[
"Oceania Nations Cup",
"OFC Nations Cup"
],
[
"Asian Cup",
"AFC Asian Cup"
],
[
"Confederations Cup",
"FIFA Confederations Cup"
],
[
"Asian Club Championship",
"AFC Champions League"
],
[
"CONCACAF Champions Cup",
"CONCACAF Champions League"
],
[
"European Champions Cup",
"UEFA Champions League"
],
[
"European Super Cup",
"UEFA Super Cup"
],
[
"FIFA Club World Championship",
"FIFA Club World Cup"
],
[
"Inter-American Cup",
"Copa Interamericana"
],
[
"Inter-Toto Cup",
"UEFA Europa League Qualifying"
],
[
"Oceania Champions Cup",
"OFC Champions League"
],
[
"South American Copa Libertadores",
"Copa Libertadores de América"
],
[
"South American Copa Mercosur",
"Copa Sudamericana"
],
[
"UEFA Cup",
"UEFA Europa League"
],
[
"African Champions League",
"CAF Champions League"
],
[
"African Super Cup",
"CAF Super Cup"
],
[
"Arab Club Champions Cup",
"Arab World Club Cup"
],
[
"CONCACAF Cup Winners Cup",
"Cup Winners Cup"
],
[
"European Cup Winners Cup",
"Cup Winners' Cup"
],
[
"Gulf Club Champions Cup",
"GCC Champions League"
],
[
"South American CONMEBOL Cup",
"Copa CONMEBOL"
],
[
"South American Recopa",
"Recopa Sudamericana"
],
[
"South American Super Cup",
"Supercopa Libertadores"
],
[
"American Major League",
"Major League Soccer"
],
[
"American A-League",
"American USL Championship"
],
[
"American D3-Pro League",
"American USL League One"
],
[
"American MLS All-Stars",
"MLS All-Stars"
],
[
"US Open Cup",
"Lamar Hunt U.S. Open Cup"
],
[
"Argentine Premier Division",
"Argentine Primera División"
],
[
"Argentine Second Division",
"Argentine Primera Nacional"
],
[
"Argentine Third Division",
"Argentine Third Division"
],
[
"Argentine Metropolitan Zone",
"Copa Argentina"
],
[
"Argentine Interior Zone",
"Argentine Interior Zone"
],
[
"Australian National Soccer League",
"Australian A-League"
],
[
"New South Wales State League",
"New South Wales State League"
],
[
"New South Wales Super League",
"New South Wales Super League"
],
[
"Queensland Premier League",
"Queensland Premier League"
],
[
"South Australian Premier League",
"South Australian Premier League"
],
[
"South Australian State League",
"South Australian State League"
],
[
"Victorian Premier League",
"Victorian Premier League"
],
[
"Victorian State League",
"Victorian State League"
],
[
"Western Australian Premier League",
"Western Australian Premier League"
],
[
"Western Australian State League",
"Western Australian State League"
],
[
"Austrian Premier Division",
"Austrian Bundesliga"
],
[
"Austrian First Division",
"Austrian 2. Liga"
],
[
"Austrian Lower Division",
"Austrian Regionalliga"
],
[
"Austrian FA Cup",
"ÖFB-Cup"
],
[
"Belgian First Division",
"Belgian Pro League"
],
[
"Belgian Second Division",
"Belgian Challenger Pro League"
],
[
"Belgian Third Division",
"Belgian National Division 1"
],
[
"Belgian Third Division A",
"Belgian National Division 1 A"
],
[
"Belgian Third Division B",
"Belgian National Division 1 B"
],
[
"Belgian Cup",
"Coupe de Belgique"
],
[
"Belgian Super Cup",
"Supercoupe de Belgique"
],
[
"Belgian League Cup",
"Belgian League Cup"
],
[
"Belgian Fourth Division A",
"Belgian Division 2 A"
],
[
"Belgian Fourth Division B",
"Belgian Division 2 B"
],
[
"Belgian Fourth Division C",
"Belgian Division 2 C"
],
[
"Belgian Fourth Division D",
"Belgian Division 2 D"
],
[
"Brazilian National First Division",
"Brazilian Campeonato Série A"
],
[
"Brazilian National Second Division",
"Brazilian Campeonato Série B"
],
[
"Brazilian National Third Division",
"Brazilian Campeonato Série C"
],
[
"Brazilian Bahia State Championship",
"Brazilian Campeonato Baiano"
],
[
"Brazilian Central State Championship",
"Brazilian Campeonato Central"
],
[
"Brazilian Gaúcho State Championship",
"Brazilian Campeonato Gaúcho"
],
[
"Brazilian Goiás State Championship",
"Brazilian Campeonato Goiano"
],
[
"Brazilian Minas Gerais State Championship",
"Brazilian Campeonato Mineiro"
],
[
"Brazilian North State Championship",
"Brazilian Campeonato Norte"
],
[
"Brazilian Northeast State Championship",
"Brazilian Campeonato Nordeste"
],
[
"Brazilian Paraná State Championship",
"Brazilian Campeonato Paranaense"
],
[
"Brazilian Pernambuco State Championship",
"Brazilian Campeonato Pernambucano"
],
[
"Brazilian Rio de Janeiro State Championship",
"Brazilian Campeonato Carioca"
],
[
"Brazilian Santa Catarina State Championship",
"Brazilian Campeonato Catarinense"
],
[
"Brazilian São Paulo State Championship",
"Brazilian Campeonato Paulista"
],
[
"Brazilian Cup",
"Copa do Brasil"
],
[
"Brazilian Champions Cup",
"Brazilian Copa dos Campeões"
],
[
"Brazilian Central Regional Cup",
"Brazilian Central Regional Cup"
],
[
"Brazilian North Regional Cup",
"Brazilian North Regional Cup"
],
[
"Brazilian Northeast Regional Cup",
"Brazilian Northeast Regional Cup"
],
[
"Brazilian Rio-São Paulo Tournement",
"Brazilian Rio-São Paulo Tournement"
],
[
"Brazilian South-Minas Regional Cup",
"Brazilian South-Minas Regional Cup"
],
[
"Brazilian Taça Brazil",
"Brazilian Taça Brazil"
],
[
"Chinese First Division A",
"Chinese Super League"
],
[
"Chinese First Division B",
"Chinese League One"
],
[
"Chinese Second Division",
"Chinese League Two"
],
[
"Chinese Lower Division",
"Chinese Lower Division"
],
[
"Croatian First Division",
"Croatian HNL"
],
[
"Croatian Second Division",
"Croatian Prva NL"
],
[
"Croatian Second Division North",
"Croatian Prva NL North"
],
[
"Croatian Second Division South",
"Croatian Prva NL South"
],
[
"Croatian Third Division Central",
"Croatian Druga NL Central"
],
[
"Croatian Third Division East",
"Croatian Druga NL East"
],
[
"Croatian Third Division North",
"Croatian Druga NL North"
],
[
"Croatian Third Division South",
"Croatian Druga NL South"
],
[
"Croatian Third Division West",
"Croatian Druga NL West"
],
[
"Croatian Lower Division",
"Croatian Treca NL"
],
[
"Croatian Cup",
"Hrvatski Kup"
],
[
"Croatian Super Cup",
"Croatian Super Cup"
],
[
"Czech First Division",
"Czech First League"
],
[
"Czech Second Division",
"Czech National Football League"
],
[
"Czech Third Division CFL",
"Bohemian Football League"
],
[
"Czech Third Division MSFL",
"Moravian-Silesian Football League"
],
[
"Czech FA Cup",
"Pohár FACR"
],
[
"Danish Premier Division",
"Danish Superliga"
],
[
"Danish First Division",
"Danish 1st Division"
],
[
"Danish Second Division",
"Danish 2nd Division"
],
[
"Danish Kvalifikationsrækken",
"Danish 3rd Division"
],
[
"Danish Cup",
"DBU Pokalen"
],
[
"Dutch Premier Division",
"Dutch Eredivisie"
],
[
"Dutch First Division",
"Dutch Eerste Divisie"
],
[
"Dutch Cup",
"KNVB Beker"
],
[
"Dutch Super Cup",
"Johan Cruijff Schaal"
],
[
"English Premier Division",
"English Premier League"
],
[
"English First Division",
"English Football League Championship"
],
[
"English Second Division",
"English Football League One"
],
[
"English Third Division",
"English Football League Two"
],
[
"English Conference",
"English National League"
],
[
"English Football EFL Cup",
"English Football League Cup"
],
[
"English Vans Trophy",
"English Football League Trophy"
],
[
"English Charity Shield",
"English FA Community Shield"
],
[
"English Conference Cup",
"Conference League Cup"
],
[
"Finnish Premier Division",
"Finnish Veikkausliiga"
],
[
"Finnish First Division",
"Finnish Ykkösliiga"
],
[
"Finnish First Division North",
"Finnish Ykkösliiga North"
],
[
"Finnish First Division South",
"Finnish Ykkösliiga South"
],
[
"Finnish Second Division East",
"Finnish Ykkönen East"
],
[
"Finnish Second Division North",
"Finnish Ykkönen North"
],
[
"Finnish Second Division South",
"Finnish Ykkönen South"
],
[
"Finnish Second Division West",
"Finnish Ykkönen West"
],
[
"Finnish Lower Division",
"Finnish Kakkonen"
],
[
"Finnish Cup",
"Suomen Cup"
],
[
"Scottish Premier Division",
"Scottish Premiership"
],
[
"Scottish First Division",
"Scottish Championship"
],
[
"Scottish Second Division",
"Scottish League One"
],
[
"Scottish Third Division",
"Scottish League Two"
],
[
"Spanish First Division",
"Spanish La Liga"
],
[
"Spanish Second Division",
"Spanish La Liga 2"
],
[
"Spanish Second Division B",
"Spanish Primera Federación"
],
[
"Spanish Second Division B1",
"Spanish Primera Federación Group 1"
],
[
"Spanish Second Division B2",
"Spanish Primera Federación Group 2"
],
[
"Spanish Second Division B3",
"Spanish Primera Federación Group 3"
],
[
"Spanish Second Division B4",
"Spanish Primera Federación Group 4"
],
[
"Spanish Lower Division",
"Spanish Segunda Federación"
],
[
"Spanish Cup",
"Spanish Copa del Rey"
],
[
"Spanish Super Cup",
"Supercopa de España"
],
[
"German First Division",
"German Bundesliga"
],
[
"German Second Division",
"German 2. Bundesliga"
],
[
"German Regional",
"German 3. Liga"
],
[
"German Regional Division East",
"German 3. Liga Osten"
],
[
"German Regional Division North",
"German 3. Liga Nord"
],
[
"German Regional Division South",
"German 3. Liga Süd"
],
[
"German Regional Division West/Southwest",
"German 3. Liga West"
],
[
"German Cup",
"German DFB-Pokal"
],
[
"German League Cup",
"German DFB-Ligapokal"
],
[
"Greek National A Division",
"Greek Super League"
],
[
"Greek National B Division",
"Greek Super League 2"
],
[
"Greek Lower Division",
"Greek Gamma Ethniki"
],
[
"Greek Cup",
"Kypello Elladas"
],
[
"Portuguese Premier League",
"Liga Portugal 1"
],
[
"Portuguese Second League",
"Liga Portugal 2"
],
[
"Portuguese Second Division B",
"Liga 3"
],
[
"Portuguese Second Division B Central",
"Liga 3 Central"
],
[
"Portuguese Second Division B North",
"Liga 3 North"
],
[
"Portuguese Second Division B South",
"Liga 3 South"
],
[
"Portuguese Third Division",
"Campeonato de Portugal"
],
[
"Portuguese Cup",
"Taça de Portugal"
],
[
"Portuguese Super Cup",
"Supertaça Cândido de Oliveira"
],
[
"Northern Irish League Premier Division",
"NIFL Premiership"
],
[
"Northern Irish League First Division",
"NIFL Championship"
],
[
"Northern Irish League Lower Division",
"Northern Irish League Lower Division"
],
[
"Northern Irish Cup",
"Irish Football Association Challenge Cup"
],
[
"Northern Irish League Cup",
"NIFL Cup"
],
[
"Northern Irish Charity Shield",
"NIFL Charity Shield"
],
[
"Irish Premier Division",
"League of Ireland Premier Division"
],
[
"Irish First Division",
"League of Ireland First Division"
],
[
"Irish Leinster Senior League Premier",
"Irish Leinster Senior League Premier"
],
[
"Irish Leinster Senior League Division One",
"Irish Leinster Senior League Division One"
],
[
"Irish Senior Challenge Cup",
"FAI Cup"
],
[
"Irish League Cup",
"League of Ireland Cup"
],
[
"Italian Cup",
"Coppa Italia"
],
[
"Italian Serie C Cup",
"Coppa Italia Serie C"
],
[
"Italian Super Cup",
"Supercoppa Italiana"
],
[
"Italian C1 Super Cup",
"Supercoppa Serie C"
],
[
"Japanese J-League 1",
"Japanese J1 League"
],
[
"Japanese J-League 2",
"Japanese J2 League"
],
[
"Japanese Administrative Division",
"Japanese J3 League"
],
[
"Japanese University League",
"Japanese University League"
],
[
"Japanese Cup",
"Japanese J.League Cup"
],
[
"Japanese Football League",
"Japanese Regional Leagues"
],
[
"Korean Amateur League",
"K League 2"
],
[
"Korean League",
"K League 1"
],
[
"Mexican First Division",
"Liga MX"
],
[
"Mexican First Division A",
"Liga de Expansión MX"
],
[
"Mexican Second Division",
"Liga Premier de México"
],
[
"Norwegian Premier Division",
"Norwegian Eliteserien"
],
[
"Norwegian First Division",
"Norwegian 1. Divisjon"
],
[
"Norwegian Second Division Group 1",
"Norwegian 2. Divisjon Group 1"
],
[
"Norwegian Second Division Group 2",
"Norwegian 2. Divisjon Group 2"
],
[
"Norwegian Second Division Group 3",
"Norwegian 2. Divisjon Group 3"
],
[
"Norwegian Second Division Group 4",
"Norwegian 2. Divisjon Group 4"
],
[
"Norwegian Second Division Group 5",
"Norwegian 2. Divisjon Group 5"
],
[
"Norwegian Second Division Group 6",
"Norwegian 2. Divisjon Group 6"
],
[
"Norwegian Second Division Group 7",
"Norwegian 2. Divisjon Group 7"
],
[
"Norwegian Second Division Group 8",
"Norwegian 2. Divisjon Group 8"
],
[
"Norwegian Third Division",
"Norwegian 3. Divisjon"
],
[
"Norwegian Cup",
"Norwegian Cupen"
],
[
"Polish First Division",
"Polish Ekstraklasa"
],
[
"Polish Second Division",
"Polish I Liga"
],
[
"Polish Lower Division",
"Polish II Liga"
],
[
"Polish FA Cup",
"Puchar Polski"
],
[
"Polish League Cup",
"Puchar Ekstraklasa"
],
[
"Polish Super Cup",
"SuperPuchar Polski"
],
[
"French First Division",
"French Ligue 1"
],
[
"French Second Division",
"French Ligue 2"
],
[
"French National",
"French Championnat National 1"
],
[
"French Cup",
"Coupe de France"
],
[
"French League Cup",
"Coupe de la Ligue"
],
[
"French Champions Trophy",
"Trophée des Champions"
],
[
"French CFA",
"French Championnat National 2"
],
[
"French Lower Division",
"French Championnat National 3"
],
[
"Turkish Premier Division",
"Turkish Süper Lig"
],
[
"Turkish 2. Division Category A",
"TFF 1. Lig"
],
[
"Turkish 2. Division Category B",
"TFF 2. Lig"
],
[
"Turkish 2. Division Category B G1",
"TFF 2. Lig G1"
],
[
"Turkish 2. Division Category B G2",
"TFF 2. Lig G2"
],
[
"Turkish 2. Division Category B G3",
"TFF 2. Lig G3"
],
[
"Turkish 2. Division Category B G4",
"TFF 2. Lig G4"
],
[
"Turkish 2. Division Category B G5",
"TFF 2. Lig G5"
],
[
"Turkish Lower Division",
"Turkish Lower Division"
],
[
"Turkish FA Cup",
"Türkiye Kupasi"
],
[
"Swedish Cup",
"Svenska Cupen"
],
[
"Swedish First Division",
"Swedish Superettan"
],
[
"Swedish Premier Division",
"Swedish Allsvenskan"
],
[
"Swedish Second Division",
"Swedish Ettan"
],
[
"Swedish Second Division East Gotaland",
"Swedish Ettan East Gotaland"
],
[
"Swedish Second Division East Svealand",
"Swedish Ettan East Svealand"
],
[
"Swedish Second Division North",
"Swedish Ettan North"
],
[
"Swedish Second Division South Gotaland",
"Swedish Ettan South Gotaland"
],
[
"Swedish Second Division West Gotaland",
"Swedish Ettan West Gotaland"
],
[
"Swedish Second Division West Svealand",
"Swedish Ettan West Svealand"
],
[
"Swedish Third Division East Svealand",
"Swedish Division 2 East Svealand"
],
[
"Swedish Third Division Middle Gotaland",
"Swedish Division 2 Middle Gotaland"
],
[
"Swedish Third Division Middle Norrland",
"Swedish Division 2 Middle Norrland"
],
[
"Swedish Third Division North Norrland",
"Swedish Division 2 North Norrland"
],
[
"Swedish Third Division North Svealand",
"Swedish Division 2 North Svealand"
],
[
"Swedish Third Division Northeast Gotaland",
"Swedish Division 2 Northeast Gotaland"
],
[
"Swedish Third Division Northwest Gotaland",
"Swedish Division 2 Northwest Gotaland"
],
[
"Swedish Third Division South Gotaland",
"Swedish Division 2 South Gotaland"
],
[
"Swedish Third Division South Norrland",
"Swedish Division 2 South Norrland"
],
[
"Swedish Third Division Southeast Gotaland",
"Swedish Division 2 Southeast Gotaland"
],
[
"Swedish Third Division Southwest Gotaland",
"Swedish Division 2 Southwest Gotaland"
],
[
"Swedish Third Division West Svealand",
"Swedish Division 2 West Svealand"
],
[
"Swiss Cup",
"Schweizer Cup"
],
[
"Swiss Lower Division",
"Swiss Promotion League"
],
[
"Swiss National Division A",
"Swiss Super League"
],
[
"Swiss National Division B",
"Swiss Challenge League"
],
[
"Welsh Premier Division",
"Welsh Cymru Premier"
],
[
"English Northern Premier League Premier Division",
"English National League North"
],
[
"English Southern League Premier Division",
"English National League South"
],
[
"English Southern League Premier Division",
"English Southern Premier Central"
]
],
"award": [
[
"English Players Player of the Year",
"English PFA Players' Player of the Year"
],
[
"English Players Young Player of the Year",
"English PFA Young Player of the Year"
],
[
"English Premier Division Team of the Week",
"English Premier League Team of the Week"
],
[
"English Premier Division Manager of the Month",
"English Premier League Manager of the Month"
],
[
"English Premier Division Player of the Month",
"English Premier League Player of the Month"
],
[
"English Premier Division Young Player of the Month",
"English Premier League Young Player of the Month"
],
[
"English Premier Division Manager of the Year",
"English Premier League Manager of the Year"
],
[
"English Players Premier Division Select",
"English Premier League Team of the Year"
],
[
"English First Division Team of the Week",
"EFL Championship Team of the Week"
],
[
"English First Division Manager of the Month",
"EFL Championship Manager of the Month"
],
[
"English First Division Player of the Month",
"EFL Championship Player of the Month"
],
[
"English First Division Young Player of the Month",
"EFL Championship Young Player of the Month"
],
[
"English First Division Manager of the Year",
"EFL Championship Manager of the Year"
],
[
"English Players First Division Select",
"EFL Championship Team of the Year"
],
[
"English Second Division Team of the Week",
"EFL One Team of the Week"
],
[
"English Second Division Manager of the Month",
"EFL One Manager of the Month"
],
[
"English Second Division Player of the Month",
"EFL One Player of the Month"
],
[
"English Second Division Young Player of the Month",
"EFL One Young Player of the Month"
],
[
"English Second Division Manager of the Year",
"EFL One Manager of the Year"
],
[
"English Players Second Division Select",
"EFL One Team of the Year"
],
[
"English Third Division Team of the Week",
"EFL Two Team of the Week"
],
[
"English Third Division Manager of the Month",
"EFL Two Manager of the Month"
],
[
"English Third Division Player of the Month",
"EFL Two Player of the Month"
],
[
"English Third Division Young Player of the Month",
"EFL Two Young Player of the Month"
],
[
"English Third Division Manager of the Year",
"EFL Two Manager of the Year"
],
[
"English Players Third Division Select",
"EFL Two Team of the Year"
],
[
"English Conference Team of the Week",
"English National League Team of the Week"
],
[
"English Conference Manager of the Month",
"English National League Manager of the Month"
],
[
"English Conference Player of the Month",
"English National League Player of the Month"
],
[
"English Conference Young Player of the Month",
"English National League Young Player of the Month"
],
[
"English Conference Manager of the Year",
"English National League Manager of the Year"
],
[
"English Players Conference Select",
"English National League Team of the Year"
],
[
"Finnish Premier Division Top Goalscorer",
"Finnish Veikkausliiga Top Goalscorer"
],
[
"Finnish Premier Division Player of the Month",
"Finnish Veikkausliiga Player of the Month"
],
[
"Finnish Premier Division Manager of the Month",
"Finnish Veikkausliiga Manager of the Month"
],
[
"Finnish Premier Division Team of the Year",
"Finnish Veikkausliiga Team of the Year"
],
[
"Finnish Premier Division Team of the Week",
"Finnish Veikkausliiga Team of the Week"
],
[
"Finnish First Division Top Goalscorer",
"Finnish Ykkönen Top Goalscorer"
],
[
"Finnish First Division Player of the Month",
"Finnish Ykkönen Player of the Month"
],
[
"Finnish First Division Manager of the Month",
"Finnish Ykkönen Manager of the Month"
],
[
"Finnish First Division Team of the Year",
"Finnish Ykkönen Team of the Year"
],
[
"Finnish First Division Team of the Week",
"Finnish Ykkönen Team of the Week"
],
[
"Scottish Player of the Year",
"PFA Scotland Players' Player of the Year"
],
[
"Scottish Young Player of the Year",
"PFA Scotland Young Player of the Year"
],
[
"Scottish Premier Division Team of the Week",
"SPFL Premiership Team of the Week"
],
[
"Scottish Premier Division Manager of the Month",
"SPFL Premiership Manager of the Month"
],
[
"Scottish Premier Division Player of the Month",
"SPFL Premiership Player of the Month"
],
[
"Scottish Premier Division Young Player of Month",
"SPFL Premiership Young Player of the Month"
],
[
"Scottish Premier Division Manager of the Year",
"SPFL Premiership Manager of the Year"
],
[
"Scottish Premier Division Team of the Year",
"SPFL Premiership Team of the Year"
],
[
"Scottish First Division Team of the Week",
"SPFL Championship Team of the Week"
],
[
"Scottish First Division Manager of the Month",
"SPFL Championship Manager of the Month"
],
[
"Scottish First Division Player of the Month",
"SPFL Championship Player of the Month"
],
[
"Scottish First Division Young Player of Month",
"SPFL Championship Young Player of the Month"
],
[
"Scottish First Division Manager of the Year",
"SPFL Championship Manager of the Year"
],
[
"Scottish First Division Team of the Year",
"SPFL Championship Team of the Year"
],
[
"Scottish Second Division Team of the Week",
"SPFL League One Team of the Week"
],
[
"Scottish Second Division Manager of the Month",
"SPFL League One Manager of the Month"
],
[
"Scottish Second Division Player of the Month",
"SPFL League One Player of the Month"
],
[
"Scottish Second Division Young Player of Month",
"SPFL League One Young Player of the Month"
],
[
"Scottish Second Division Manager of the Year",
"SPFL League One Manager of the Year"
],
[
"Scottish Second Division Team of the Year",
"SPFL League One Team of the Year"
],
[
"Scottish Third Division Team of the Week",
"SPFL League Two Team of the Week"
],
[
"Scottish Third Division Manager of the Month",
"SPFL League Two Manager of the Month"
],
[
"Scottish Third Division Player of the Month",
"SPFL League Two Player of the Month"
],
[
"Scottish Third Division Young Player of Month",
"SPFL League Two Young Player of the Month"
],
[
"Scottish Third Division Manager of the Year",
"SPFL League Two Manager of the Year"
],
[
"Scottish Third Division Team of the Year",
"SPFL League Two Team of the Year"
],
[
"German First Division Team of the Week",
"German Bundesliga Team of the Week"
],
[
"German First Division Player of the Month",
"German Bundesliga Player of the Month"
],
[
"German First Division Manager of the Year",
"German Bundesliga Manager of the Year"
],
[
"German First Division Top Goalscorer",
"German Bundesliga Top Goalscorer"
],
[
"German Second Division Team of the Week",
"German 2. Bundesliga Team of the Week"
],
[
"German Second Division Player of the Month",
"German 2. Bundesliga Player of the Month"
],
[
"German Second Division Manager of the Year",
"German 2. Bundesliga Manager of the Year"
],
[
"German Second Division Top Goalscorer",
"German 2. Bundesliga Top Goalscorer"
],
[
"Greek Premier Division Team of the Week",
"Greek Superleague Team of the Week"
],
[
"Greek Premier Division Player of the Year",
"Greek Superleague Player of the Year"
],
[
"Greek Premier Division Manager of the Year",
"Greek Superleague Manager of the Year"
],
[
"Greek Premier Division Top Goalscorer",
"Greek Superleague Top Goalscorer"
],
[
"Greek Second Division Team of the Week",
"Greek Football League Team of the Week"
],
[
"Greek Second Division Player of the Year",
"Greek Football League Player of the Year"
],
[
"Greek Second Division Manager of the Year",
"Greek Football League Manager of the Year"
],
[
"Greek Second Division Top Goalscorer",
"Greek Football League Top Goalscorer"
],
[
"Italian Serie A Manager of the Year",
"Italian Serie A Panchina d'Oro"
],
[
"Italian Serie A Top Goalscorer",
"Italian Serie A Capocannoniere"
],
[
"Italian Serie B Manager of the Year",
"Italian Serie B Panchina d'Argento"
],
[
"French First Division Team of the Week",
"French Ligue 1 Team of the Week"
],
[
"French First Division Team of the Year",
"French Ligue 1 Team of the Year"
],
[
"French Players First Division Player of the Year",
"French Ligue 1 Players' Player of the Year"
],
[
"French First Division Player of the Year",
"French Ligue 1 Player of the Year"
],
[
"French First Division Goalkeeper of the Year",
"French Ligue 1 Goalkeeper of the Year"
],
[
"French Second Division Team of the Week",
"French Ligue 2 Team of the Week"
],
[
"French Second Division Team of the Year",
"French Ligue 2 Team of the Year"
],
[
"French Players Second Division Player of the Year",
"French Ligue 2 Players' Player of the Year"
],
[
"French Second Division Player of the Year",
"French Ligue 2 Player of the Year"
],
[
"French Second Division Goalkeeper of the Year",
"French Ligue 2 Goalkeeper of the Year"
],
[
"French Players National Player of the Year",
"French National Players' Player of the Year"
],
[
"Turkish Premier Division Team of the Week",
"Turkish Süper Lig Team of the Week"
],
[
"Turkish Premier Division Team of the Year",
"Turkish Süper Lig Team of the Year"
],
[
"Turkish First Division Team of the Week",
"TFF 1. Lig Team of the Week"
],
[
"Turkish First Division Team of the Year",
"TFF 1. Lig Team of the Year"
],
[
"FIFA World Player of the Year",
"Ballon d'Or"
],
[
"World Footballer Of The Year",
"Best FIFA Men's Player"
],
[
"European Footballer of the Year",
"UEFA Men's Player of the Year"
],
[
"South American Footballer of the Year",
"Rey del Fútbol de América"
],
[
"Oceania Player of the Year",
"Oceania Footballer of the Year"
],
[
"Welsh Team of the Week",
"English National League North Team of the Week"
],
[
"Welsh Player of the Year",
"English National League North Player of the Year"
],
[
"Welsh Young Player of the Year",
"English National League North Youth of the Year"
],
[
"Welsh Top Goalscorer",
"English National League North Top Goalscorer"
],
[
"Welsh Manager of the Year",
"English National League North Manager of the Year"
],
[
"Welsh Manager of the Month",
"English National League North Manager of the Month"
],
[
"Welsh Team of the Week",
"English National League South Team of the Week"
],
[
"Welsh Player of the Year",
"English National League South Player of the Year"
],
[
"Welsh Young Player of the Year",
"English National League South Youth of the Year"
],
[
"Welsh Top Goalscorer",
"English National League South Top Goalscorer"
],
[
"Welsh Manager of the Year",
"National League South Manager of the Year"
],
[
"Welsh Manager of the Month",
"National League South Manager of the Month"
],
[
"Welsh Team of the Week",
"English Southern Premier Team of the Week"
],
[
"Welsh Player of the Year",
"English Southern Premier Player of the Year"
],
[
"Welsh Young Player of the Year",
"English Southern Premier Youth of the Year"
],
[
"Welsh Top Goalscorer",
"English Southern Central Premier Top Goalscorer"
],
[
"Welsh Manager of the Year",
"English Southern Premier Manager of the Year"
],
[
"Welsh Manager of the Month",
"English Southern Premier Manager of the Month"
]
]
};
