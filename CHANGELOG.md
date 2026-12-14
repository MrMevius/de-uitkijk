# Change log

Op hoofdlijnen, nieuwste eerst. Wordt getoond op Beheer → Change log. Elke release krijgt hier een kopje
`## <versie> — <datum>` met een paar bullets; een test controleert dat de bovenste versie gelijk is aan `VERSION`.

## 0.52.0 — 2026-12-14

- Beheer → Overzicht heeft een lijst *Aandachtspunten*: open vragen, voorstellen voor het huishouden en uitnodigingen die nog niet gebruikt zijn (met of de link verlopen is), elk met een knop ernaartoe. Schermen die langer dan een week uit staan, zijn ingeklapt.
- Huishouden krijgt in het menu een teller voor voorstellen die wachten, net als Vragen. Een voorstel noemt de bron met de tekst van het feit in plaats van alleen "feit 57", en schrijft "witte fiets van Noëlle" in plaats van "wit van Noëlle".
- Vragen tonen wanneer het gebeurde in plaats van wanneer de vraag gemaakt is. De naamknoppen zetten wie onlangs langskwam vooraan en tonen er acht; de rest staat achter "meer". De uitleg bovenaan is ingeklapt.
- Op de telefoon schuift het menu naar het tabblad waar je bent, en een vervaging rechts laat zien dat er meer is. Op Gezichten staat onder een dichtgeklapte persoon geen lege balk meer.

## 0.51.1 — 2026-12-13

- Raakt het ChatGPT-abonnement zijn gebruikslimiet, dan wacht de AI een uur en probeert het daarna opnieuw; Beheer → AI laat zien tot wanneer. Op 30 november gaf hij het na drie pogingen in zes minuten op, waardoor vier highlights zonder beschrijving bleven.
- Een vraag over een highlight die na 14 dagen nog openstaat, verdwijnt vanzelf, zodat er plek komt voor nieuwe vragen. Vragen over het huishouden blijven staan (Weet ik niet sluit ze).
- Van een bezorger of dienstverlener wordt geen merk, model of kenteken meer gevraagd: die rijden steeds in een ander busje.
- Vragen noemen een voertuig netjes: "de rode bestelbus van DPD" in plaats van "de rood van DPD".

## 0.51.0 — 2026-12-13

- Elke camera heeft nu vaste plekken in beeld, zoals de voordeur, de kliko's, de carport, de parkeerplaatsen achterin en de oprit langs het huis. Loopt iemand van de ene plek naar de andere, dan hoort de AI dat met die namen. Daardoor staat er nu bijvoorbeeld "Iemand loopt van de voordeur naar het pad richting de oprit", "Tineke loopt vanaf de carport naar het huis" en "Jasper loopt naar de carport".
- Beheer → Situatie toont per camera een daglichtbeeld met de vaste plekken (blauw) en de straatkant voor auto's (oranje), zodat je kunt controleren of ze kloppen.

## 0.50.2 — 2026-12-13

- De situatie per camera noemt nu ook wat er normaal staat: de kliko's naast het pad bij de voordeur, de geparkeerde auto's voor de schuur en onder de carport, de verlichte spullen achter de carport. Zo ziet de AI de kliko's minder snel als persoon. Op 12 december schreef hij bij de voordeur nog drie keer op rij "Iemand loopt vanaf de oprit naar de voordeur" terwijl daar niemand was; nu is dat drie keer ruis.

## 0.50.1 — 2026-12-13

- Beheer → Situatie: het icoon in de kop van de plattegrond staat weer naast de titel.

## 0.50.0 — 2026-12-13

- Nieuw tabblad Beheer → Situatie: een plattegrond van huis, schuur, erf, oprit en straat met de vier camera's en hun kijkrichting. Per camera staat ernaast de zin die de AI over die camera krijgt. Wijs je een camera aan, dan licht die op de kaart en in de lijst op.

## 0.49.0 — 2026-12-13

- De AI weet nu per camera hoe die hangt en waar hij naar kijkt: de voordeurcamera hangt in de deur en kijkt naar buiten, achter het huis kijkt de camera vanaf het huis naar de schuur, enzovoort. Tot nu toe zag de AI één los beeld en wist hij niet waar het huis of de straat was.
- De AI krijgt ook mee hoe Frigate een persoon door het beeld zag lopen. Daardoor klopt de richting vaker: "Een persoon loopt naar buiten, weg van de voordeur" in plaats van "loopt naar de voordeur" voor iemand die de deur uit stapt, en "Tineke loopt over het erf naar de schuur" in plaats van "naar de woning".
- Gemeten op 14 recente highlights met een persoon: bij ongeveer tien klopte de richting beter, de rest bleef gelijk; bij auto's veranderde er niets.

## 0.48.2 — 2026-12-13

- Ziet de AI zelf niemand waar Frigate alleen een persoon meldde, en is er geen gezicht herkend, dan telt de highlight als ruis en verdwijnt hij uit de rotatie. Tot nu toe gebeurde dat alleen als de server "niemand" in de zin las; zei de AI het zelf, dan bleef het een echte gebeurtenis. Op 7 en 12 december kwam zo vijf keer "Niemand is zichtbaar bij de rolcontainers" (voordeur) in beeld.
- Die vijf highlights van de afgelopen twee weken zijn eenmalig als ruis gemarkeerd; in het archief blijven ze staan.

## 0.48.1 — 2026-12-10

- Is de eigenaar van een voertuig dezelfde persoon als die de AI al noemt, dan staat er "zijn" of "haar": "Mark loopt naar zijn auto" in plaats van "Mark loopt langs de auto van Mark".
- Een gelezen kenteken van een bekend voertuig wordt niet meer zomaar gekoppeld aan de auto waar iemand bij staat. Op 6 december las Frigate het kenteken van Arjans Subaru, die achter Rubens Kuga stond, en schreef de AI "Ruben loopt naar de auto van Arjan".
- Register: kenteken 83-JL-NT is weggehaald bij de Ford Kuga van Ruben; het hoort bij de Subaru van Arjan.

## 0.48.0 — 2026-12-10

- De AI beschrijft actiever wat iemand doet, in plaats van waar die in beeld staat. "Jasper is deels zichtbaar onderaan in beeld; de auto's staan geparkeerd" wordt "Jasper loopt het erf op", en "Een persoon staat bij de voordeur" wordt bijvoorbeeld "Een persoon loopt naar de voordeur". In de afgelopen week was meer dan de helft van de beschrijvingen zo'n passieve zin.
- Geparkeerde auto's en "er is niemand zichtbaar" komen alleen nog in de zin als ze ertoe doen.
- Begint een beschrijving met "Iemand", dan komt daar net als bij "Een persoon" de naam in zodra die bekend is.

## 0.47.1 — 2026-12-10

- De AI ziet niet meer zo snel een bekende fiets die er niet is. Zag Frigate geen fiets, dan noemt de AI er alleen een als die echt op het beeld staat, en een kruiwagen, rolcontainer of kar is geen fiets. Op 10 december om 09:05 werd een groene kruiwagen nog "een witte fiets met rode achterreflector" (die van Noëlle); nu staat er "Een persoon duwt een kruiwagen over de oprit."
- Een bekende fiets telt alleen nog als bekend (en dus minder zwaar) als Frigate ook een fiets zag.

## 0.47.0 — 2026-12-10

- Krijgt één camera de focus en is die tegel minstens half zo breed als het scherm, dan toont het dashboard daar het scherpe 4K-beeld (main stream) in plaats van het 640×360-beeld. Het scherpe beeld verschijnt pas als het loopt; tot die tijd, en als het niet lukt, blijf je het gewone beeld zien. Na de focus gaat de tegel terug.
- Alleen op apparaten die 4K H.265 kunnen afspelen en geen telefoon zijn, en voorlopig alleen met het standaardprofiel (niet op de winkel- en slaapkamer-tv).
- Het scherpe beeld komt via Frigate, dat het al van de camera's ophaalt: de camera's krijgen er geen verbinding bij. Het gewone beeld komt nog steeds rechtstreeks van de camera's, zodat het dashboard blijft werken als Frigate uitvalt.

## 0.46.0 — 2026-12-10

- De AI zegt nu of een auto aankomt of wegrijdt. Frigate volgt elke auto door het beeld; komt die van de straat het erf op, dan "komt aan", gaat hij naar de straat, dan "rijdt weg". Op 9 december zagen een auto die om 19:12 vertrok en om 21:14 terugkwam er nog bijna hetzelfde uit; ook een Dacia die wegreed heette "rijdt de oprit op".
- Dit werkt op Oprit / Pad en Achter het huis 1, de camera's die de weg naar de straat zien. Staat er ook iemand in beeld, dan noemt de AI het alleen als die persoon bij de auto hoort.
- Herkent de AI merk en model, en staat er precies één zo'n voertuig in het register, dan geldt het als bekend en komt de eigenaar in de zin: "De witte bestelbus van Roel rijdt de oprit op." Op 9 december zag de AI Roels Hyundai H-1 met aanhanger wel, maar noemde hem niet. Een andere kleur, een ander kenteken of een kenmerk van een ander voertuig (zoals Roels aanhanger bij een "Sprinter") houdt dat tegen.

## 0.45.3 — 2026-12-10

- Huishouden: de vraag "Van wie is de auto met kenteken ACHTERTHUIS1?" verdwijnt. Frigate las de cameranaam in beeld ("Achter t huis #1") als kenteken. Een kenteken telt nu alleen als het 4 tot 8 tekens heeft, met minstens één cijfer.

## 0.45.2 — 2026-12-10

- Vragen: de rolvraag ("Wie is …?") heeft nu de knop "Bezoeker" in plaats van "Vaste bezoeker", zoals in Huishouden. Ook iemand die af en toe langskomt, zoals Karel de Geus, past daar nu onder. Een bezoeker met een naam telt als bekend en dus minder zwaar mee voor de highlights.

## 0.45.1 — 2026-11-19

- Huishouden: een voorstel dat een nieuwe bundeling niet meer doet, verdwijnt weer. In 0.45.0 bleef het staan, waardoor de "Fiesta of Focus?"-vraag niet wegging.
- Huishouden: de AI ziet nu welke gegevens jij hebt vastgezet en stelt daar geen vraag meer over, zoals opnieuw "stationwagen of hatchback?" voor Johans Corolla.

## 0.45.0 — 2026-11-19

- Huishouden: leest Frigate een kenteken vaak (minstens 3 keer in twee weken) dat niet in het register staat, dan vraagt het systeem van wie die auto is, met de laatste foto erbij. De eerste vraag gaat over 96-NBF-1, dat Frigate vaker las dan welk kenteken uit het register ook.
- Huishouden: haalt een antwoord alle feiten weg waar een voertuig op steunt, dan vraagt het systeem of dat voertuig nog klopt. Bij nee gaat het uit het register en uit de bekende kentekens van Frigate.
- Huishouden: een twijfel over een merk of model dat nergens meer in de feiten of het register staat, wordt niet meer gesteld. Zo kwam "Fiesta of Focus?" voor Gideon terug nadat je het al had beantwoord.
- Huishouden: voorstellen nemen alleen nog vaste kenmerken over, dus niet meer "grotendeels verborgen", "links in beeld" of zowel "stationwagen" als "hatchback". Een voorstel dat bij een nieuwe bundeling gelijk blijft, blijft gewoon staan in plaats van steeds opnieuw te verschijnen.
- De AI krijgt geen losse feiten meer die alleen herhalen wat al in het register staat. Roels bus krijgt nu wel "open aanhanger met ladders" mee; dat viel eerder weg.

## 0.44.1 — 2026-11-19

- De suggestie "Veel valse alarmen" geeft bij geparkeerde auto's nu het juiste advies: een automasker in Frigate over die parkeerplek. De oude tekst zei dat De Uitkijk zo'n auto vanzelf laag telt, maar Frigate liet de tv de camera dan toch steeds vergroten. Voor Achter het huis 1 is zo'n masker op 19 november geplaatst over de hoek bij de heg en de rechterrand; dat scheelt ongeveer 40 % van de auto-meldingen van die camera.

## 0.44.0 — 2026-11-18

- De suggestie "Veel valse alarmen" komt alleen nog als het nog steeds gebeurt: minstens 3 keer in de laatste 3 dagen. Is het opgelost, dan verdwijnt de kaart vanzelf. De kaart voor Oprit / Pad overdag telde na het straatmasker van 11 november nog oude gevallen mee.
- De kaart noemt de waarschijnlijke oorzaak uit de valse alarmen zelf, in plaats van altijd spinnenweb, infrarood en koplampen. Bijvoorbeeld: "alleen een voertuig, zonder persoon, meestal stilstaand". Ook staat erbij hoeveel het er per dag waren, zodat je ziet of het afneemt.
- Onder de kaart staan de drie nieuwste voorbeelden; tik erop om de clip te zien en te controleren of de AI gelijk had.

## 0.43.1 — 2026-11-18

- "Zijn dit dezelfde?" bij twee voertuigen met elk een kenteken: je kiest nu zelf welk kenteken klopt ("Ja, kenteken V-363-LN"). Eerder koos het systeem, en voor Roels bus koos het het verkeerde.

## 0.43.0 — 2026-11-18

- Vermoedt het systeem wie het is, dan vraagt het "Is dit Johan?" met één knop: "Ja, dit is Johan (bewoner)". Is het iemand anders, dan kies je zoals altijd hieronder.
- Heb je net iemand een naam gegeven en loopt binnen twee minuten op dezelfde camera weer één persoon, dan vult het systeem die naam zelf in (zichtbaar als beantwoord door "systeem"). Frigate leert daar geen gezicht van, voor de zekerheid.
- Een bewoner die je net hebt genoemd en die binnen twee minuten op een andere camera opduikt, telt als bekend. Zo wordt dezelfde wandeling van auto naar voordeur minder vaak een tweede highlight met een tweede vraag.
- Huishouden: twee voertuigen van dezelfde eigenaar met hetzelfde merk en model maar een ander kenteken (zoals Roels Hyundai H-1 als V-363-LN en V-636-LN) geven nu de vraag "Zijn dit dezelfde?". Bij ja blijft het kenteken dat jij hebt ingevuld.

## 0.42.0 — 2026-11-18

- De AI geeft van elk voertuig nu apart door wat hij ziet: soort, kleur, merk, model, kenteken, of het herkenbaar is en of het om dat voertuig draait. Het systeem hoeft dat niet meer uit een zin te halen, zodat een kenteken of merk niet meer gemist wordt omdat de AI het anders opschreef. Vooraf gemeten: even goed als voorheen.

## 0.41.0 — 2026-11-18

- Nieuw: een evaluatie van de AI met jouw antwoorden als ijkpunt. Voor een aanpassing aan de AI kijkt die opnieuw naar beelden waarvan je al hebt verteld wie of wat het was: ziet hij de persoon, herkent hij de auto, vindt hij een 👍-highlight echt? Zo is vooraf te zien of een verandering beter of slechter uitpakt. Het is een beheercommando; op het scherm verandert niets.

## 0.40.0 — 2026-11-18

- Geparkeerde auto's op een vaste plek worden minder vaak een highlight. Staat een auto stil op een plek waar de AI eerder minstens twee keer "alleen geparkeerde auto's" zag, dan telt hij laag ("auto op vaste parkeerplek"). Vooral Achter het huis 1 had hier veel last van.
- Na een antwoord als "Tineke (bewoner)" staat de naam meteen in de beschrijving ("Tineke loopt naar de voordeur"), zonder nieuwe AI-beschrijving. Alleen als de zin anders moet, kijkt de AI opnieuw.
- De AI schrijft na een antwoord over een persoon alleen nog een feit als er iets vast te leggen is: bedrijfskleding, een logo of het eigen voertuig. Eerder leverde dat bijna alleen "Tineke is bewoner" op.
- Samen ongeveer een derde minder AI-aanroepen per dag.

## 0.39.3 — 2026-11-17

- Schrijft de AI zelf dat er niemand te zien is, dan geldt dat nu ook: geen "Wie is dit?" en, als Frigate alleen een persoon meldde, geen highlight. De AI sprak zichzelf soms tegen ("niemand te zien", maar toch "persoon gezien").

## 0.39.2 — 2026-11-17

- Staat de persoon die Frigate zag klein in beeld, dan krijgt de AI die plek ook uitvergroot te zien. Op het hele beeld kon hij de spullen onder de carport niet van een persoon onderscheiden; op de uitvergroting zag hij dat er niemand stond.

## 0.39.1 — 2026-11-17

- De AI was te voorzichtig: hij schreef "geen persoon zichtbaar" maar twijfelde toch, waardoor de vraag over de carport bleef staan. Ziet hij de plek goed en staat er niemand, dan zegt hij nu "nee". Alleen als het te donker of te wazig is blijft het twijfel.
- Open "Wie is dit?"-vragen krijgen alsnog de plek waar Frigate de persoon zag en worden opnieuw bekeken.

## 0.39.0 — 2026-11-17

- Geen "Wie is dit?" meer als er niemand te zien is. Ziet Frigate een persoon die er niet is (zoals op 17 november in de spullen onder de carport bij Achter het huis 1), dan zegt de AI dat nu en komt er geen vraag. Zo'n open vraag wordt ingetrokken.
- De AI hoort van Frigate waar in het beeld de persoon stond, zodat hij daar goed kijkt en een kleine of half verborgen persoon minder snel mist. Bij twijfel, bijvoorbeeld in het donker, blijft de vraag gewoon komen.

## 0.38.2 — 2026-11-15

- Beheer → Overzicht is compacter en past op een laptop op één scherm: kleinere tegels, diensten en camera's op één regel, Schermen en "Highlights op de tv" naast elkaar, kortere uitleg.
- Op een telefoon liep Beheer rechts buiten beeld; de pagina past nu in de breedte.

## 0.38.1 — 2026-11-15

- "Van wie is deze auto?" gaat alleen nog over een geparkeerde auto als die de enige in beeld is, of als de gebeurtenis om die auto draait. Bij een rij geparkeerde auto's was niet te zien welke de AI bedoelde. Zo'n open vraag wordt ingetrokken.
- De AI raadt op nachtbeelden (zwart-wit) geen merk, model of kenteken meer, tenzij het echt te zien is. Op 15 november zag hij vier "Volkswagen Golfs" waar geen Golf stond.

## 0.38.0 — 2026-11-15

- Wijs je twee keer of vaker een naam van Frigate af ("Niet Roel"), dan markeert Beheer → Gezichten de foto's van die persoon die toen al in de bibliotheek stonden als verdacht (gestippelde rand, knop "Verdachte foto's kiezen"). Onder Vragen verschijnt dan een melding.
- De leermeter telt bij "Voertuigen herkend" alleen nog auto's die de AI duidelijk zag. Auto's in het donker of half verborgen onder de carport, die nooit herkend kunnen worden, drukten het percentage onterecht.
- "Zijn dit dezelfde auto?" wordt ook gevraagd als bij één van de twee het model ontbreekt, zoals Johans "donkere Toyota" naast zijn Corolla.

## 0.37.0 — 2026-11-14

- Op een telefoon toont het dashboard geen highlights meer, in staande en liggende stand: de camera's krijgen het hele scherm. Op tv's, pc's en tablets blijven de highlights zoals ze waren.

## 0.36.1 — 2026-11-14

- Herkende Frigate twee mensen en wijs je er één af ("Niet Roel"), dan blijft de andere naam gewoon staan. Eerder stond er dan twee keer dezelfde naam ("Johan Mevius en Johan Mevius").

## 0.36.0 — 2026-11-13

- Herkent Frigate iemand verkeerd, dan staat bij de highlight "Dit is niet …" (bij de vraag) of "Niet …" (in het archief). De naam gaat eraf, de highlight telt weer gewoon mee en wordt opnieuw beschreven, en daarna volgt de vraag "Wie is dit?".
- Gezichten die Frigate leert, moeten nu scherp en niet overbelicht zijn. Wazige infraroodvlekken komen niet meer in de gezichtenbibliotheek; twee daarvan bij Roel zorgden ervoor dat Frigate iedereen met een donkere muts voor Roel hield.

## 0.35.0 — 2026-11-13

- Auto's uit het huishouden met een kenteken staan voortaan ook in Frigate. Frigate zet dan de naam bij de auto ("Tesla Model 3 van Mark"), ook in de Frigate-app, en verbetert een kenteken dat het net verkeerd leest. Wijzigingen in het register gaan vanzelf mee; onder Beheer → Huishouden staat hoeveel auto's erin staan.
- Een auto met zo'n naam telt in De Uitkijk niet als herkende persoon.

## 0.34.1 — 2026-11-13

- "Was dit een goede highlight?" wordt pas gevraagd als de AI de highlight bekeken heeft. Vindt de AI het ruis, dan verdwijnt een open vraag vanzelf.

## 0.34.0 — 2026-11-13

- Een highlight die de AI ruis vond of die 👎 kreeg, houdt geen andere highlights meer tegen als daarin iets nieuws gebeurt. Een persoon na een geparkeerde auto wordt dus gewoon een highlight.
- Een highlight met 👍 of een antwoord blijft een highlight. Daardoor schuift de volgende clip van hetzelfde bezoek niet meer in zijn plaats. Highlights met 👍 blijven ook in het archief.
- Een bekende auto maakt een gebeurtenis alleen nog "bekend" als er geen onbekende persoon bij is. "Een persoon loopt langs de rode Tesla" telt dus weer volledig mee.
- Leren van 👍/👎 gebeurt per camera, dagdeel én soort (persoon, voertuig, overig): een 👎 op een kat drukt geen personen meer.
- Alerts op meerdere camera's die op elkaar aansluiten worden één gebeurtenis, ook als er nog één liep. De clip toont bij voorkeur de persoon, niet een geparkeerde auto.
- Een naam uit gezichtsherkenning komt alleen in de beschrijving als er één persoon in beeld was.
- Suggesties bij "Wie is dit?" komen niet meer van een auto die alleen geparkeerd staat. Een kenteken telt bij vragen alleen als er één voertuig in beeld was. Het camerawatermerk ANNKE is geen kenteken.

## 0.33.1 — 2026-11-13

- 👍/👎 alleen nog bij de vraag "Was dit een goede highlight?", niet meer bij elke vraag. Na een antwoord staat er even een korte bevestiging die vanzelf verdwijnt.

## 0.33.0 — 2026-11-13

- Bij "Wie is dit?" staat een suggestie wie het waarschijnlijk is, met de reden: iemand die je in hetzelfde bezoek al benoemde, een gezicht dat Frigate toen herkende, of de eigenaar van een bekend voertuig (kenteken of door de AI herkend). Een klik vult de naam in; jij bevestigt.

## 0.32.0 — 2026-11-13

- Een antwoord op "Van wie is deze auto?" gaat meteen in Huishouden als duidelijk is welk voertuig het is; een nieuwe eigenaar komt erbij zonder rol. Twijfelgevallen blijven bij het bundelen.
- Nieuwe vraag "Zijn dit dezelfde auto?" bij dubbele voertuigen in Huishouden (zelfde kenteken, of zelfde eigenaar, merk en model); "ja" voegt ze samen.
- De rol van een persoon volgt het antwoord dat het vaakst gegeven is, niet meer alleen het nieuwste.

## 0.31.0 — 2026-11-13

- Het dagmaximum van de AI telt na een herstart of update gewoon door; Beheer → AI toont ook de aanroepen voor feiten en het huishouden.
- Eén regel voor wat een kenteken is: tekst als "SCHUUR" gaat niet meer naar de AI of in vragen.
- Een verwijderd feit of een verwijderd of samengevoegd item in Huishouden telt als wijziging: oudere beschrijvingen worden opnieuw gemaakt voor er een voertuigvraag over komt.
- Voertuigvragen alleen nog over highlights, niet over gebeurtenissen die je in het archief niet terugvindt.

## 0.30.1 — 2026-11-13

- Geen reeksen bijna gelijke clips meer in het archief: een highlight die uit het rekenvenster van twee dagen viel, liet de volgende van dezelfde reeks alsnog highlight worden. Oudere highlights zijn eenmalig rechtgezet (17 eruit); highlights met een antwoord of 👍 bleven staan.
- Een highlight die later dan een dag na het moment geselecteerd wordt, krijgt nu ook een AI-beschrijving.
- De leermeter telt nu ook personen die Frigate herkende maar die geen highlight werden; een antwoord zonder naam ("onbekend") telt niet meer als "via jou".

## 0.30.0 — 2026-11-12

- De AI krijgt nu het opgeschoonde register (wie is wie, welk voertuig van wie), plus nieuwe feiten die er nog niet in staan, in plaats van alle losse feiten met dubbelingen en momentopnames.
- Leest Frigate een kenteken uit het register, dan weet het systeem zeker welk voertuig en welke eigenaar het is, wat de AI ook zegt.
- Een auto zonder merk of kenteken ("zwarte compacte hatchback") telt nooit meer als bekend; de voertuigen van de afgelopen twee weken zijn eenmalig zo nagekeken.
- Herkent Frigate een gezicht, dan noemt de beschrijving die naam, ook als de AI hem vergat.
- Geen feiten meer over losse voorwerpen zoals een koffer of tas; het feit over de ANNEKE-koffer is verwijderd.
- Nieuw op Beheer → AI: "Leert het systeem?", per dag of week hoeveel personen en voertuigen herkend worden zonder jouw antwoord, en hoeveel vragen er nog nodig zijn.

## 0.29.1 — 2026-11-11

- Een twijfelvraag die al openstond, krijgt alsnog de antwoordknoppen zodra de nieuwe bundeling klaar is.

## 0.29.0 — 2026-11-11

- Het huishouden stelt zelf vragen op Vragen: bij twijfel ("Fiesta of Focus?") met antwoordknoppen, en over wat ontbreekt: merk en model van vage voertuigen, kentekens en wie iemand is.
- Elk antwoord gaat meteen in het register en wordt een feit voor de AI; feiten die niet meer kloppen vervallen. Daarna bundelt het huishouden vanzelf opnieuw.
- "Weet ik niet" slaat een vraag voorgoed over; er staan hooguit drie huishoudvragen tegelijk open.

## 0.28.2 — 2026-11-11

- De highlights onder "Zelfde bezoek" zijn af te spelen: klik op het plaatje en de clip speelt groot onder de lijst.

## 0.28.1 — 2026-11-11

- Na het beantwoorden of overslaan van een vraag blijft de kaart staan met je antwoord, zodat je de highlight nog 👍/👎 kunt geven; "Sluiten" haalt hem weg.

## 0.28.0 — 2026-11-11

- Huishouden bundelt nu automatisch: uit, elke dag of elke week, op een dag en tijd die je zelf kiest (standaard zondag 05:00). De wekelijkse run stond al in de documentatie maar was nooit gebouwd.

## 0.27.0 — 2026-11-11

- Elke nacht een back-up van de database met alles wat het systeem geleerd heeft (30 dagen, 12 weken, 12 maanden); zichtbaar op Beheer → Overzicht.
- Nieuw blok Schermen op Beheer → Overzicht: welke tv's aan staan, welke versie ze draaien en of alle camera's beeld geven.
- Minder voertuigvragen: niet meer over auto's zonder merk of kenteken, grotendeels verborgen voertuigen en voertuigen die je al hebt benoemd (ook bij een net verkeerd gelezen kenteken).
- Geen "Wie is dit?" meer over piepkleine figuurtjes in de verte; de best zichtbare personen worden eerst gevraagd.
- Eén antwoord voor het hele bezoek: andere highlights van dezelfde persoon binnen een kwartier staan aangevinkt bij de vraag.
- 👍/👎 nu ook bij de vragen, en in het archief een filter "Nog niet beoordeeld".
- Zoeken in het archief op wie of wat (naam, bijnaam, pakket, merk, kenteken), met een periode van–tot.

## 0.26.0 — 2026-11-11

- Vloeiendere overgang naar focus: de camera met een alert schuift soepel naar voren met een gloed en een ring die op het kader inzoomt, de andere camera's volgen één voor één en worden gedimd.
- Het alertlabel springt in beeld met een pulserende stip; highlights komen na een alert zacht terug in beeld.

## 0.25.0 — 2026-11-11

- Na het afspelen blijft een highlight op de tv stilstaan op het interessantste moment (waar de persoon het best te zien is) in plaats van op het laatste beeld.

## 0.24.2 — 2026-11-11

- Bijnamen uit Huishouden tellen als dezelfde persoon: "Tini" wordt Tineke Mevius en krijgt geen eigen knop meer.
- Mensen uit het huishoudregister staan ook bij de snelknoppen.

## 0.24.1 — 2026-11-11

- Wijzigingen heet nu Change log en staat onderaan in het menu, net boven Naar dashboard.

## 0.24.0 — 2026-11-11

- Nieuwe pagina Beheer → Wijzigingen met dit overzicht; wordt bij elke update bijgewerkt.

## 0.23.1 — 2026-11-11

- Het tabblad AI-gesprekken heet nu AI-log.

## 0.23.0 — 2026-11-11

- Nieuwe pagina Beheer → AI-log: elke AI-aanroep van de afgelopen 14 dagen met beeld, letterlijke prompt en ruw antwoord.

## 0.22.5 — 2026-11-11

- Namen uit eerdere antwoorden (ook zonder geleerd gezicht, zoals buren en eigenaren van voertuigen) staan nu als snelknop bij de vragen.
- Een getypte voornaam wordt ook aan die namen gekoppeld ("roel" → "Roel Snippe").

## 0.22.4 — 2026-11-11

- De clip loopt door tot na het moment van het AI-beeld, ook als Frigate de persoon na het alert nog volgde.

## 0.22.3 — 2026-11-11

- De clip begint waar de persoon in beeld komt, niet waar een geparkeerde auto het alert startte.
- Bestaande highlights waarvan de clip de persoon miste, zijn eenmalig gecorrigeerd.

## 0.22.2 — 2026-11-11

- Kliko's, rolcontainers en kruiwagens tellen niet meer als voertuig; geen "Van wie is deze auto?" meer over een kliko.

## 0.22.1 — 2026-11-11

- Geen dubbele voertuigvraag meer na een antwoord: een highlight wordt eerst opnieuw beschreven met de nieuwste feiten.

## 0.22.0 — 2026-11-11

- Nieuwe pagina Beheer → Huishouden: wie is wie en welk voertuig van wie is, gebundeld uit feiten en antwoorden.

## 0.21.0 — 2026-11-10

- Meer antwoorden op "Wie is dit?": familie, buren, vaste hulp en voorbijganger.

## 0.20.3 — 2026-11-09

- Verbeteringen na de eindtest: juiste detecties per highlight, beter AI-beeld bij personen, thumbnail ook als Frigate de snapshot kwijt is.

## 0.20.2 — 2026-11-09

- Geen zijaanzichten meer als gezichtsfoto; Frigate bouwt zijn gezichtsmodel opnieuw op na verwijderen.

## 0.20.1 — 2026-11-09

- De gezichtenbibliotheek wordt altijd vers uit Frigate gelezen.

## 0.20.0 — 2026-11-09

- Geparkeerde voertuigen tellen als ruis; kentekens uit Frigate; nieuwe pagina Beheer → Gezichten.
- Alerts komen direct binnen via Frigate's websocket.

## 0.19.2 — 2026-11-09

- Een voertuig dat op de achtergrond geparkeerd staat, geeft de highlight geen label meer.

## 0.19.1 — 2026-11-09

- Gezichten leren wordt opnieuw geprobeerd als Frigate even niet beschikbaar is.

## 0.19.0 — 2026-11-09

- Gezichten worden ook uit de 4K-opname geleerd als Frigate zelf geen gezichtsfoto bewaarde.

## 0.18.3 — 2026-11-09

- Geen vraag over voertuigen waarvan merk en model niet te lezen zijn.

## 0.18.2 — 2026-11-09

- Beantwoorde highlights worden eerst opnieuw beschreven.

## 0.18.1 — 2026-11-09

- Geen vraag over voertuigen die de AI niet uit elkaar kan houden.

## 0.18.0 — 2026-11-09

- Vragen over elke onbekende persoon en elk onbekend voertuig, ook geparkeerde.

## 0.17.0 — 2026-11-09

- Nieuw uiterlijk van de beheerpagina.

## 0.16.0 — 2026-11-09

- Highlights spelen één keer en daarna elke tien minuten opnieuw (instelbaar).

## 0.15.1 — 2026-11-09

- Highlight-tegels blijven staan tot een andere highlight hun plek inneemt.

## 0.15.0 — 2026-11-09

- Vijf highlights tegelijk op de tv; drempel voor de selectie instelbaar.

## 0.14.0 — 2026-11-09

- Ook vragen over fietsen en scooters; één schrijfwijze per persoon.

## 0.13.1 — 2026-11-09

- De AI gebruikt jouw antwoord in de beschrijving ("Tineke loopt naar de container").

## 0.13.0 — 2026-11-09

- Leren van antwoorden: Frigate leert gezichten, highlights worden opnieuw beschreven, bekende mensen tellen minder zwaar.

## 0.12.0 — 2026-11-09

- Kleinere highlight naast de camera's; enkele foutjes opgelost.

## 0.11.1 — 2026-11-08

- Feiten alleen over vaste kenmerken, niet over één situatie.

## 0.11.0 — 2026-11-08

- Feiten voor de AI ontstaan automatisch uit beantwoorde vragen.

## 0.10.0 — 2026-11-08

- Nieuwe pagina Beheer → Vragen: het systeem vraagt wat het nog niet weet en doet suggesties.

## 0.9.0 — 2026-11-08

- De beheerpagina heeft tabbladen.

## 0.8.1 — 2026-11-08

- De AI kijkt naar een beeld uit de 4K-opname.

## 0.8.0 — 2026-11-08

- Feiten over het huishouden helpen de AI bij beschrijvingen.

## 0.7.0 — 2026-11-08

- Tv's herstellen zichzelf en laden na een update vanzelf opnieuw; monitoring per camera; highlights leren van 👍/👎.

## 0.6.0 — 2026-11-08

- Frigate wordt via een eigen account met inlog gelezen.

## 0.5.1 — 2026-11-08

- Lichter AI-model voor de beschrijvingen.

## 0.5.0 — 2026-11-08

- AI-beschrijvingen van highlights.

## 0.4.0 — 2026-11-08

- Highlights: de interessantste gebeurtenissen van de dag op de tv, en een archief.

## 0.3.1 — 2026-11-08

- Datumbalk vrij van de tegels op staande schermen.

## 0.3.0 — 2026-11-08

- Eén adres voor iedereen (uitkijk.mrmevius.nl) met inlog; sessies verlopen niet.

## 0.2.1 — 2026-11-08

- Live-status werkt via de publieke route; muiscursor zichtbaar zodra de muis beweegt.

## 0.2.0 — 2026-11-08

- Inloggen voor toegang van buiten het thuisnetwerk.

## 0.1.0 — 2026-11-08

- Eerste versie: live camerabeelden op de tv, met focus op camera's met een alert.
