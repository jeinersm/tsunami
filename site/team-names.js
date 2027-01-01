// @ts-check
// A playful LGBTQ+ name beside each cap color, and a line on what it refers to. Everyone at a practice sees the same names,
// because the day picks them. Two days in three the names play on the cap colors, each from its own color's list. On the
// third day they come from one set of four that go together. In the weeks of Trans Day of Remembrance and World AIDS Day,
// teams are named for people we remember. Each line is a name, what it refers to, and the Wikipedia article that says so, for
// the ones someone opened and checked (January 1, 2027). Leave the article out when it doesn't back the line.
import { modal } from "./app-state.js?v=__BUILD__";
import { cite } from "./sources.js?v=__BUILD__";
import { h, isoDay } from "./view-helpers.js?v=__BUILD__";

const lines = (text) =>
  text.trim().split("\n").map((line) => {
    const [name, about, article] = line.split(" | ");
    return { name, about, article };
  });
const sets = (text) => text.trim().split("\n\n").map(lines);

const COLORS = Object.fromEntries(
  Object.entries({
    white: `
Storms | The white-haired weather goddess of the X-Men. | Storm (Marvel Comics)
Cloud Nines | Caryl Churchill's play where men play women. | Cloud 9 (play)
Prices of Salt | The 1952 lesbian novel that became "Carol". | The Price of Salt
White Hankies | One color in the 1970s hanky code.
Frost Fairs | Where Virginia Woolf's Orlando falls in love. | Orlando: A Biography
White Tanks | The ribbed tank top. | Sleeveless shirt
Harvey Milks | The Mayor of Castro Street. | Harvey Milk
Elsas | Her "Let It Go" became a coming-out song. | Let It Go
Cricket Whites | From the match in E. M. Forster's "Maurice". | Maurice (1987 film)
Snowbirds | Northerners who winter in Palm Springs.
Gandalfs | Gandalf the White, played by Ian McKellen. | Gandalf
White Diamonds | Elizabeth Taylor's perfume. | White Diamonds
Angels | Tony Kushner's "Angels in America". | Angels in America
Sailor Suits | From Charles Demuth's paintings of sailors.
Lilies | Oscar Wilde decorated his rooms with them. | Oscar Wilde
Heated Rivals | "Heated Rivalry", the gay hockey romance. | Heated Rivalry
Vanillas | The opposite of kinky.
Like a Virgins | Madonna sang it in a wedding dress in 1984. | Like a Virgin (song)
Polar Bears | In bear slang, a bear whose hair has gone white. | Bear (gay culture)
Tighty-Whities | White briefs.
Unicorns | White in the old tapestries. | The Lady and the Unicorn
Powdered Wigs | The look in London's 18th-century molly houses.
Two Brides | A lesbian wedding.
Marilyns | The white dress over the subway grate. | White dress of Marilyn Monroe
Bianca Del Rios | The "Drag Race" winner. | Bianca Del Rio
Club Tropicanas | The Wham! video with the white Speedos. | Club Tropicana
White Tuxedos | Blues singer Gladys Bentley's famous outfit. | Gladys Bentley
Ghosts | Guys who stop answering on Grindr.
Switches | Switch wears white in "The Matrix". | List of Matrix series characters
Antinouses | The young man Emperor Hadrian loved. | Antinous
Betty Whites | Rose on "The Golden Girls". | Betty White
White Stripes | The middle of the trans flag. | Transgender flag
Pierrots | David Bowie's clown in "Ashes to Ashes". | Ashes to Ashes (David Bowie song)
Edmund Whites | The author of "A Boy's Own Story". | Edmund White
Ice Queens | Figure skaters.
Warhol Wigs | Andy Warhol's silver-white wigs. | Andy Warhol
Candy Darlings | The platinum-blond trans actress and Warhol star. | Candy Darling
White Swans | The male swans in Matthew Bourne's "Swan Lake". | Swan Lake (Bourne)
White Parties | The all-white circuit party in Palm Springs. | Circuit party
Tennis Whites | What Billie Jean King and Martina Navratilova wore.
Calla Lilies | Robert Mapplethorpe's famous flower photos. | Robert Mapplethorpe
Foam Parties | The nightclub kind.
Second Stripes | White is the nonbinary flag's second stripe. | Non-binary flag
Silver Foxes | Older gay men with gray hair.
White Ties | Marlene Dietrich wore one in "Morocco" in 1930. | Morocco (film)
Marble Davids | Michelangelo's statue. | David (Michelangelo)
White Crows | Ballet star Rudolf Nureyev's childhood nickname. | The White Crow
White Horses | Still pouring on Telegraph in Oakland. | White Horse Inn (Oakland, California)
Lab Coats | For Dr. Magnus Hirschfeld's Berlin institute. | Institut für Sexualwissenschaft
Clutched Pearls | What you do when you're shocked.
White Towels | What you wear at a bathhouse. | Gay bathhouse
Snow Whites | The princess who lived with seven men. | Snow White
`,
    blue: `
Poseidons | The Greek sea god, who loved Pelops. | Poseidon
Little Mermaids | The Hans Christian Andersen story. | The Little Mermaid
Never Nudes | Tobias Fünke of "Arrested Development". | Fünke family
Bigger Splashes | David Hockney's 1967 pool painting. | A Bigger Splash
Blue Crushes | The 2002 surfing movie. | Blue Crush
Springboards | For diver Greg Louganis. | Greg Louganis
Blue Pawprints | Did you know "Blue's Clues" had a Pride parade?
Navy Hankies | A color in the hanky code. | Handkerchief code
Blue Hairs | Dyed hair, popular with queer people. | Blue hair
Blue Angels | The film that made Marlene Dietrich a star. | The Blue Angel
Blueboys | A gay magazine that started in 1974. | Blueboy (magazine)
Double Denims | A denim shirt with jeans.
Indigo Girls | Amy Ray and Emily Saliers, who sing "Closer to Fine". | Indigo Girls
Blue Neighbourhoods | Troye Sivan's first album, from 2015. | Blue Neighbourhood
Serenities | What blue stood for on the 1978 rainbow flag. | Rainbow flag (LGBTQ)
Daxes | Jadzia Dax, in blue on "Deep Space Nine". | Jadzia Dax
Stone Butches | Leslie Feinberg's novel "Stone Butch Blues". | Stone Butch Blues
Bluebirds | They fly over the rainbow.
Friends of Dorothy | An old code for gay. | Friend of Dorothy
Mystiques | The blue X-Men shape-shifter. | Mystique (character)
Sailor Neptunes | Half of a couple in "Sailor Moon". | Sailor Neptune
Ma Raineys | The blues star who sang "Prove It on Me Blues". | Ma Rainey
Village Sailors | The Village People's "In the Navy". | In the Navy
Bi Lights | Pink, purple and blue lighting. | Bisexual lighting
Blue Stars | A tattoo some lesbians wore in 1950s Buffalo. | Nautical star
Bluestockings | A queer feminist bookstore in New York. | Bluestockings (bookstore)
Warmest Colors | "Blue Is the Warmest Color". | Blue Is the Warmest Colour
501s | What the Castro clones wore. | Castro clone
Blue Boxes | The TARDIS from "Doctor Who". | TARDIS
Smalltown Boys | Bronski Beat's 1984 song about leaving home. | Smalltown Boy
Royal Blues | "Red, White & Royal Blue". | Red, White & Royal Blue
Tiny Dancers | Elton John's "blue jean baby".
Sapphires | Ruby's wife on "Steven Universe". | Steven Universe
Dorys | The blue fish voiced by Ellen DeGeneres. | Finding Dory
A Trains | Billy Strayhorn wrote "Take the 'A' Train". | Take the "A" Train
Empresses of the Blues | Blues singer Bessie Smith's title. | Bessie Smith
Ocean Vuongs | The author of "On Earth We're Briefly Gorgeous". | Ocean Vuong
Moonlights | The 2016 Best Picture winner. | Moonlight (2016 film)
Waves | Virginia Woolf's 1931 novel. | The Waves
`,
    orange: `
Orange Hankies | In the hanky code, it means anything goes. | Handkerchief code
Bathhouse Bettes | Bette Midler got started at a gay bathhouse. | Continental Baths
Channel Oranges | Frank Ocean's 2012 album. | Channel Orange
Ziggy Stardusts | David Bowie's red-haired alien rock star. | Ziggy Stardust (character)
Peaches | The fruit in "Call Me by Your Name". | Call Me by Your Name (film)
International Oranges | The bridge isn't red. | International orange
Velmas | The orange sweater in "Scooby-Doo". | Velma Dinkley
Clownfish | They're all born male, and some become female. | Clownfish
Leeloos | The orange-haired hero of "The Fifth Element". | The Fifth Element
Dutch Oranges | First country with same-sex marriage, in 2001. | Same-sex marriage in the Netherlands
Ginger Minjes | The "All Stars" winner from 2025. | RuPaul's Drag Race All Stars season 10
Sunset Stripes | The oranges on the lesbian flag. | Lesbian flags
Tangerines | The 2015 film about two trans women in Hollywood. | Tangerine (film)
Apricots | Oliver's word in "Call Me by Your Name".
Only Fruits | "Oranges Are Not the Only Fruit". | Oranges Are Not the Only Fruit
Ms. Frizzles | Lily Tomlin on "The Magic School Bus". | The Magic School Bus
Carrots | Gilbert's name for Anne of Green Gables. | Anne of Green Gables
Healers | What orange stood for on the 1978 rainbow flag. | Rainbow flag (LGBTQ)
Castro Halloweens | The street party that filled Castro Street. | Halloween in the Castro
Jinkx Monsoons | The red-haired queen who won "Drag Race" twice. | Jinkx Monsoon
Querelles | Fassbinder's last film, about a sailor. | Querelle
Litchfields | The prison in "Orange Is the New Black". | Orange Is the New Black
Juice Boycotts | The 1977 gay boycott of Anita Bryant's juice. | Anita Bryant
Orange Aprons | Home Depot, a lesbian favorite.
Sunset Boulevards | The Norma Desmond movie. | Sunset Boulevard (film)
Saffys | Saffron on "Absolutely Fabulous". | Absolutely Fabulous
Sanderson Sisters | The witches in "Hocus Pocus". | Hocus Pocus (1993 film)
Peaches Christs | Your host for Midnight Mass. | Peaches Christ
Mimosas | The drag brunch drink.
Williams of Orange | King William III, rumored to love men. | William III of England
Screwdrivers | Vodka and orange juice, or the tool.
Hard Hats | The Village People's construction worker. | Village People
Aperol Spritzes | The gay vacation drink.
Torch Songs | Harvey Fierstein's "Torch Song Trilogy". | Torch Song Trilogy
Firebirds | The 1910 ballet from Diaghilev's company. | The Firebird
Monarchs | José Sarria, the Widow Norton. | José Sarria
Spray Tans | For Pride weekend.
Sunflowers | Another of Oscar Wilde's decorations. | Oscar Wilde
`,
    black: `
Little Black Dresses | A drag closet basic.
Tuxedos | Stormé DeLarverie's stage outfit.
Babadooks | The movie monster who became a gay icon. | The Babadook
Leather Jackets | The look of 1950s gay motorcycle clubs. | Leather subculture
Black Swans | The Natalie Portman ballet thriller. | Black Swan (film)
Darkrooms | Harvey's camera shop at 575 Castro. | Castro Camera
Joan Jetts | Sang "Crimson and Clover" to a "her". | Crimson and Clover
Morticias | Morticia Addams and the black dress. | Morticia Addams
Ace Rings | A black ring some asexual people wear. | LGBTQ symbols
Motorcycle Contingents | Dykes on Bikes, always first at Pride. | Dykes on Bikes
Twelve Inches | A disco record, officially. | Twelve-inch single
Black Hankies | One of the hanky code colors. | Handkerchief code
Carmillas | The lesbian vampire of an 1872 story. | Carmilla
Nightwoods | Djuna Barnes's 1936 novel. | Nightwood
Drag Kings | A suit and a drawn-on mustache.
Hungers | The 1983 vampire film with Catherine Deneuve. | The Hunger (1983 film)
Sontag Streaks | Susan Sontag's white streak in black hair.
Blackouts | Justin Torres's prizewinning 2023 novel. | Blackouts (novel)
Harnesses | The one you save for Folsom and Dore. | Folsom Street Fair
Black Cats | José's stage on Montgomery Street. | Black Cat Bar
Trinitys | Black leather in "The Matrix".
Midnight Cowboys | The only X-rated Best Picture winner. | Midnight Cowboy
Smoky Eyes | The eye makeup.
Top Hats | From Sarah Waters's "Tipping the Velvet". | Tipping the Velvet
Black Sheep | The odd one out in the family.
Sea Witches | Ursula, drawn to look like Divine. | Ursula (The Little Mermaid)
Lestats | The vampire in love with Louis. | Interview with the Vampire (TV series)
Catwomen | Eartha Kitt played the part. | Eartha Kitt
Wednesdays | Christina Ricci's Wednesday Addams. | Wednesday Addams
Maltese Falcons | Sam Spade, with dinner at John's Grill. | John's Grill
Batwomen | Kate Kane, a lesbian superhero since 2006. | Batwoman
Blackbeards | The pirate in "Our Flag Means Death". | Our Flag Means Death
Combat Boots | A lesbian classic.
Black Sails | The pirate show with a love story between men.
Vampire Lesbians | From Charles Busch's off-Broadway play. | Vampire Lesbians of Sodom
Eagles | Sunday beer bust on 12th Street.
Fishnets | The stockings.
San Juniperos | The "Black Mirror" love story. | San Junipero
Jolly Rogers | For pirates Anne Bonny and Mary Read. | Anne Bonny
Frank-N-Furters | From "The Rocky Horror Picture Show". | The Rocky Horror Picture Show
Elviras | The Mistress of the Dark. | Cassandra Peterson
Bowler Hats | Sally Bowles in "Cabaret". | Cabaret (1972 film)
`,
    brown: `
Lone Stars | Bears on the Harrison Street patio.
Catcher's Mitts | "A League of Their Own". | A League of Their Own
Redwoods | A weekend at the River.
Thelmas and Louises | The 1991 road movie. | Thelma & Louise
Fauns | Nijinsky's spotted costume from 1912. | Afternoon of a Faun (Nijinsky)
Birkenstocks | The classic lesbian sandal.
Squirrelfriends | What RuPaul calls the queens.
Hot Coffees | Compton's, at Turk and Taylor, in 1966. | Compton's Cafeteria riot
Tweeds | What lesbian writers wore in the 1920s.
Toads | Frog's best friend in Arnold Lobel's books. | Frog and Toad
Acoustic Guitars | For lesbian folk singers.
Xenas | The warrior, and Gabrielle's close friend. | Xena
Tool Belts | For lesbians who fix things.
Desert Hearts | The 1985 film about two women in Reno. | Desert Hearts
Mustaches | What every Castro clone grew. | Castro clone
Lumberjacks | Flannel and a beard.
Gay Rodeos | The first one was held in Reno in 1976. | International Gay Rodeo Association
Beards | A fake girlfriend or boyfriend. | Beard (companion)
Carhartts | The brown work pants.
Cubs | Younger bears. | Bear (gay culture)
Timberlands | The tan work boots.
Toklas Brownies | From Alice B. Toklas's 1954 cookbook. | The Alice B. Toklas Cook Book
Iced Coffees | The gay drink, even in winter.
Brownie Marys | Mary Rathbun's treats for Ward 86. | Brownie Mary
Hiking Boots | Lesbians love a hike.
Brokebacks | "Brokeback Mountain", from 2005. | Brokeback Mountain
Satyrs | A gay motorcycle club that started in 1954. | Satyrs Motorcycle Club
Otters | Slimmer, hairy gay men. | Bear (gay culture)
Priscillas | The drag queens' bus across Australia. | The Adventures of Priscilla, Queen of the Desert
Horse Girls | Girls who love horses.
Rita Mae Browns | The author of "Rubyfruit Jungle". | Rita Mae Brown
Calamity Janes | Doris Day's cowgirl, who sang "Secret Love". | Calamity Jane (1953 film)
Brown Bears | Big, hairy gay men. | Bear (gay culture)
Corduroys | The brown pants.
Brown Paper Wrappers | The gay magazine "ONE" won the right to be mailed. | One, Inc. v. Olesen
Teddy Bears | The soft kind of bear.
Whiskey Neats | Whiskey, no ice.
Leather Sandals | Gay writer Edward Carpenter made his own. | Edward Carpenter
Cigar Smokers | For poet Amy Lowell, who smoked them in public. | Amy Lowell
`,
    green: `
Hunter Hankies | Green is one of the hanky code colors. | Handkerchief code
Cherry Groves | Fire Island's other gay town. | Cherry Grove, New York
Fried Green Tomatoes | The movie about Idgie and Ruth. | Fried Green Tomatoes
Shamrocks | Ireland voted in marriage equality in 2015. | Same-sex marriage in the Republic of Ireland
Sissinghursts | The garden Vita Sackville-West planted. | Sissinghurst Castle Garden
Leaves of Grass | Walt Whitman's life's work. | Leaves of Grass
Lokis | The trickster in green, who is bi and genderfluid.
Frogs | Toad's best friend in Arnold Lobel's books. | Frog and Toad
Aros | The aromantic flag is green. | Aromanticism
Ms. Greens | The green M&M. | M&M's
Dolores Parks | Gay Beach, up at 20th and Church. | Mission Dolores Park
Ramblers | The Ramble in Central Park. | The Ramble and Lake
Elphabas | The green witch in "Wicked". | Elphaba
Calamuses | Whitman's poems about loving men. | Calamus (poems)
Queen Annes | The queen in "The Favourite". | The Favourite (2018 film)
Matchas | The green tea drink.
Naturals | Green stood for nature on the first rainbow flag. | Rainbow flag (LGBTQ)
Foresters | The Subaru with the "XENA LVR" plates.
Poison Ivys | Harley Quinn's girlfriend. | Poison Ivy (character)
Radical Faeries | Gay men gathering in the woods since 1979. | Radical Faeries
Emerald Cities | Where Dorothy is headed in Oz. | Emerald City
Succulents | The easy houseplant.
Green Carnations | Oscar Wilde's secret sign, the story goes. | The Green Carnation
Ladies on Fire | "Portrait of a Lady on Fire". | Portrait of a Lady on Fire
Cucumbers | Russell T Davies's 2015 series. | Cucumber (British TV series)
Mints | Karaoke at 1942 Market.
Jarman Gardens | Filmmaker Derek Jarman's beach garden. | Derek Jarman
Shegos | The villain in "Kim Possible". | List of Kim Possible characters
Green Dresses | Keira Knightley's in "Atonement". | Green dress of Keira Knightley
Green Fairies | Absinthe, loved by Verlaine and Rimbaud. | Absinthe
Chartreuses | One of the three colors on the genderqueer flag.
Hulklings | The Marvel hero who married Wiccan. | Hulkling
Brats | Charli xcx's bright green summer of 2024. | Brat (album)
Green Lanterns | Alan Scott, the gay first Green Lantern. | Alan Scott
Pines | The gay beach town on Fire Island. | Fire Island Pines, New York
Kale Salads | Lunch before a circuit party.
Monsteras | The houseplant.
Plant Parents | People with a lot of houseplants.
`,
  }).map(([color, text]) => [color, lines(text)]),
);
const SETS = sets(`
Chers | The singer of "Believe". | Believe (Cher song)
Dollys | Dolly Parton, the drag queen favorite. | Dolly Parton
Gagas | The singer of "Born This Way". | Born This Way (song)
Madonnas | The singer of "Vogue". | Vogue (song)

Annes | Anne Lister, who kept a coded diary. | Anne Lister
Ladies of Llangollen | Two women who ran away together in 1778. | Ladies of Llangollen
Chevaliers | The Chevalier d'Éon, spy and fencer. | Chevalière d'Éon
Christinas | The Swedish queen who gave up the crown. | Christina, Queen of Sweden

Saving Faces | Alice Wu's 2004 comedy. | Saving Face (2004 film)
Happy Togethers | Wong Kar-wai's 1997 film. | Happy Together (1997 film)
Wedding Banquets | Ang Lee's 1993 comedy. | The Wedding Banquet
Handmaidens | Park Chan-wook's 2016 film. | The Handmaiden

High Fives | Glenn Burke's, before the Castro knew him. | High five
Billie Jeans | Billie Jean King, who beat Bobby Riggs. | Billie Jean King
Renées | Renée Richards, who played the 1977 US Open. | Renée Richards
Babes | Babe Didrikson Zaharias, Olympian and golfer. | Babe Didrikson Zaharias

Duckwalks | One of the five elements of vogue. | Vogue (dance)
Dips | The fall that ends a vogue performance. | Vogue (dance)
Catwalks | One of the five elements of vogue. | Vogue (dance)
Tens | The top score at a ball: "Tens across the board."

Watermelon Women | Cheryl Dunye's 1996 film. | The Watermelon Woman
Pariahs | Dee Rees's 2011 film. | Pariah (2011 film)
Cleos | Queen Latifah's part in "Set It Off". | Set It Off (film)
Shug Averys | The singer Celie loves in "The Color Purple". | The Color Purple

Wire Hangers | From "Mommie Dearest". | Mommie Dearest (film)
Baby Janes | "What Ever Happened to Baby Jane?" | What Ever Happened to Baby Jane? (film)
Showgirls | The 1995 cult movie. | Showgirls
Valley Dolls | "Valley of the Dolls". | Valley of the Dolls (film)

Cockettes | Midnight at the Palace in North Beach. | The Cockettes
Sisters | Easter in Dolores Park with Hunky Jesus. | Sisters of Perpetual Indulgence
Finocchios | Upstairs at 506 Broadway until 1999. | Finocchio's Club
Imperial Courts | José's court, still crowning empresses. | Imperial Court System

Marshas | Marsha P. Johnson, of the Stonewall uprising. | Marsha P. Johnson
Sylvias | Sylvia Rivera, who fought for trans people. | Sylvia Rivera
Miss Majors | Miss Major Griffin-Gracy, who was at Stonewall. | Miss Major Griffin-Gracy
Stormés | Stormé DeLarverie, who guarded lesbian bars. | Stormé DeLarverie

LaBeijas | Crystal LaBeija's pioneering ballroom house. | House of LaBeija
Xtravaganzas | The all-Latino ballroom house. | House of Xtravaganza
Ninjas | The house that voguing star Willi Ninja started. | Willi Ninja
Duprees | The house of Paris Dupree. | Paris Dupree

Death Drops | The drag move that ends flat on the floor. | Vogue (dance)
Lip Syncs | How queens stay on "Drag Race". | RuPaul's Drag Race
Wig Reveals | A wig under the wig.
Snatch Games | The celebrity impression round on "Drag Race". | Snatch Game

Chavelas | Chavela Vargas, who sang love songs about women. | Chavela Vargas
Juan Gabriels | The Mexican superstar singer. | Juan Gabriel
Walter Mercados | The caped astrologer on Spanish TV. | Walter Mercado
Fridas | Frida Kahlo, who loved men and women. | Frida Kahlo

Kikis | A get-together to gossip.
Teas | Gossip.
Shades | A subtle insult. | Ball culture
Reads | An insult, done well. | Ball culture

U-Hauls | The joke that lesbians move in fast. | U-Haul lesbian
Carabiners | The lesbian key ring.
Flannels | The lesbian shirt.
Potlucks | The classic lesbian get-together.

Ellies | The hero of "The Last of Us". | Ellie (The Last of Us)
Korras | The Avatar who walks off with Asami. | Korra
Heartstoppers | Nick and Charlie. | Heartstopper (TV series)
Willows | The witch on "Buffy the Vampire Slayer". | Willow Rosenberg

Gay Games | Opened at Kezar Stadium in 1982. | Gay Games
EuroGames | Europe's LGBTQ sports championships. | EuroGames
IGLAs | Our sport's yearly LGBTQ+ championships. | IGLA+
Outgames | The Gay Games' rival. | World Outgames

Garlic Breads | An asexual community joke.
Cakes | An asexual community symbol.
Dragons | An asexual community symbol.
Aces | Short for asexual. | Asexuality

Crop Tops | The short shirt.
Jockstraps | The underwear.
Short Shorts | The shorter the better.
Paper Fans | The ones people clack at circuit parties.

Achilleses | The best fighter in the "Iliad". | Achilles
Patrocluses | The one Achilles loved. | Achilles and Patroclus
Sacred Bands | Ancient Thebes's army of male couples. | Sacred Band of Thebes
Amazons | Wonder Woman's people. | Wonder Woman

Sylvesters | Mighty real at the Opera House in 1979. | Sylvester (singer)
Weather Girls | They sang "It's Raining Men". | It's Raining Men
Cowleys | The man behind Sylvester's synthesizers. | Patrick Cowley
Mirror Balls | The disco ball.

Twin Peaks | The big windows at Castro and Market. | Twin Peaks Tavern
Studs | Started on Folsom, and back on Folsom. | The Stud (bar)
El Rios | Salsa on the patio.
Esta Noches | On 16th Street until 2014.

Bonas | "Good" in Polari, old British gay slang. | Polari
Zhooshes | To fix your hair or outfit, in Polari. | Polari
Fantabulosas | "Wonderful" in Polari. | Polari
Vadas | To look at someone, in Polari. | Polari

Dorothys | Bea Arthur on "The Golden Girls". | The Golden Girls
Blanches | Rue McClanahan on "The Golden Girls". | The Golden Girls
Roses | Betty White on "The Golden Girls". | The Golden Girls
Sophias | Estelle Getty on "The Golden Girls". | The Golden Girls

Pink Pony Clubs | Chappell Roan's gay bar song. | Pink Pony Club
Silk Chiffons | MUNA's 2021 song: "Life's so fun." | Muna (band)
Padams | Kylie's 2023 hit. | Padam Padam (song)
Monteros | Lil Nas X's number one. | Montero (Call Me by Your Name)

Mattachines | A gay group that started in 1950. | Mattachine Society
Bilitises | Del and Phyllis's group, from 1955. | Daughters of Bilitis
Vanguards | The Tenderloin kids with the brooms.
Lavender Menaces | Lesbians who took over a 1970 feminist meeting. | Lavender Menace

Cheerleaders | "But I'm a Cheerleader", the 1999 comedy. | But I'm a Cheerleader
Birdcages | The drag club movie with Robin Williams. | The Birdcage
Hedwigs | "Hedwig and the Angry Inch". | Hedwig and the Angry Inch (musical)
Wong Foos | "To Wong Foo", the drag road trip. | To Wong Foo, Thanks for Everything! Julie Newmar

Giovannis | James Baldwin's "Giovanni's Room". | Giovanni's Room
Barbary Lanes | Mrs. Madrigal's house on Russian Hill. | Tales of the City (novel)
Zamis | Audre Lorde's 1982 book. | Zami: A New Spelling of My Name
Dancers | Andrew Holleran's "Dancer from the Dance". | Dancer from the Dance

Shanes | The heartbreaker on "The L Word". | The L Word
Bettes | The art director on "The L Word". | The L Word
Alices | The one who drew the Chart on "The L Word". | The L Word
Danas | The tennis player on "The L Word". | The L Word

Mauds | On Cole Street until 1989. | Last Call at Maud's
Amelias | On Valencia, before it was the Elbo Room. | Rikki Streicher
Pegs | Out on Geary until 1988. | Peg's Place (bar)
Wild Side Wests | On Cortland, with the toilets in the garden. | Wild Side West

Sally Rides | The first American woman in space. | Sally Ride
Turings | Alan Turing, who helped break Nazi codes. | Alan Turing
Lynn Conways | The trans computer chip pioneer. | Lynn Conway
Ben Barreses | The trans Stanford brain scientist. | Ben Barres

Brendas | Brenda Howard, the bi "Mother of Pride". | Brenda Howard
Lemon Bars | The unofficial bisexual dessert.
Bad Sitters | The joke that bi people can't sit in a chair.
Cuffed Jeans | The bi way to wear jeans.

They/Thems | The pronouns. | Singular they
Euphorias | Feeling right in your gender.
Chosen Names | The name you pick for yourself.
Chosen Families | The friends who become your family. | Chosen family

Sapphos | The poet from the island of Lesbos. | Sappho
Audre Lordes | The poet and author of "Zami". | Audre Lorde
Mary Olivers | The poet of wild geese. | Mary Oliver
Adrienne Riches | The poet who wrote "Diving into the Wreck". | Adrienne Rich

Rustins | The organizer of the 1963 March on Washington. | Bayard Rustin
Hansberrys | The author of "A Raisin in the Sun". | Lorraine Hansberry
Gittingses | Barbara Gittings, who got gay books into libraries. | Barbara Gittings
Kamenys | Frank Kameny, fired for being gay in 1957. | Frank Kameny
`);
const TRANS_HEROES = sets(`
Sylvia Rivera | Fought for trans people from the 1960s on. | Sylvia Rivera
Marsha P. Johnson | An activist who was part of the Stonewall uprising. | Marsha P. Johnson
Miss Major Griffin-Gracy | Spent decades standing up for trans women of color. | Miss Major Griffin-Gracy
Felicia Elizondo | Made sure San Francisco remembered Compton's. | Felicia Elizondo

Christine Jorgensen | An American whose transition made front pages in 1952. | Christine Jorgensen
Lou Sullivan | A San Francisco writer who brought trans men together. | Lou Sullivan
Leslie Feinberg | The author of "Stone Butch Blues". | Leslie Feinberg
Billy Tipton | A jazz pianist who lived as a man for decades. | Billy Tipton

Alan L. Hart | A doctor who helped find tuberculosis early. | Alan L. Hart
Michael Dillon | A British doctor who wrote about being trans in 1946. | Michael Dillon
Ben Barres | A trans brain scientist at Stanford. | Ben Barres
Lynn Conway | Helped change how computer chips are designed. | Lynn Conway

Jackie Shane | A soul singer who was a star in Toronto in the 1960s. | Jackie Shane
SOPHIE | A music producer who changed the sound of pop. | Sophie (musician)
Cecilia Gentili | A New York activist, writer and actor. | Cecilia Gentili
Lorena Borjas | Looked after trans immigrants in Queens, New York. | Lorena Borjas
`);
const LOST_TO_AIDS = sets(`
Sylvester | The San Francisco disco star. Died in 1988. | Sylvester (singer)
Patrick Cowley | The San Francisco dance musician. Died in 1982. | Patrick Cowley
Bobbi Campbell | A San Francisco nurse and early AIDS activist. Died in 1984. | Bobbi Campbell
Randy Shilts | The author of "And the Band Played On". Died in 1994. | Randy Shilts

Tom Waddell | The founder of the Gay Games. Died in 1987. | Tom Waddell
Glenn Burke | The first Major League player to come out. Died in 1995. | Glenn Burke
Leonard Matlovich | The Air Force sergeant who fought the ban. Died in 1988. | Leonard Matlovich
Pedro Zamora | Taught millions about HIV on TV. Died in 1994. | Pedro Zamora

Essex Hemphill | A poet of Black gay life. Died in 1995. | Essex Hemphill
Marlon Riggs | The filmmaker who made "Tongues Untied". Died in 1994. | Marlon Riggs
Alvin Ailey | The choreographer of "Revelations". Died in 1989. | Alvin Ailey
Assotto Saint | A Haitian-born poet and publisher. Died in 1994. | Assotto Saint

Keith Haring | The artist with the dancing figures. Died in 1990. | Keith Haring
Félix González-Torres | An artist who made piles of candy. Died in 1996. | Félix González-Torres
Howard Ashman | The lyricist of "The Little Mermaid". Died in 1991. | Howard Ashman
Vito Russo | The author of "The Celluloid Closet". Died in 1990. | Vito Russo
`);
export const TEAM_NAMES = { COLORS, SETS, TRANS_HEROES, LOST_TO_AIDS };

/**
 * The name for a cap color at a practice, or null for a color it doesn't use.
 * @param {{ start: number, raw: { team_colors?: string[] | null } }} p @param {string | null} color
 * @returns {{ name: string, about: string, article?: string } | null}
 */
export function campName(p, color) {
  const place = p.raw.team_colors?.indexOf(color || "") ?? -1;
  if (!color || place < 0) return null;
  const date = isoDay(p.start), [year, , dayOfMonth] = date.split("-").map(Number), day = Date.parse(date) / 864e5;
  const remembered = date.slice(5) >= "11-14" && date.slice(5) <= "11-20"
    ? { of: TRANS_HEROES, since: dayOfMonth - 14 }
    : date.slice(5) >= "11-25" && date.slice(5) <= "12-01"
    ? { of: LOST_TO_AIDS, since: dayOfMonth === 1 ? 6 : dayOfMonth - 25 }
    : null;
  if (remembered) {
    // A new set every other day, starting from a different one each year.
    const { name, about, article } = remembered.of[(year + (remembered.since >> 1)) % remembered.of.length][place];
    return { name: "For " + name, about, article };
  }
  const third = Math.floor(day / 3), list = COLORS[color];
  const { name, about, article } = day % 3 && list
    ? list[(third * 2 + day % 3 - 1) % list.length]
    : SETS[third % SETS.length][place];
  return { name: "The " + name, about, article };
}

const wiki = (/** @type {string} */ article) =>
  "https://en.wikipedia.org/wiki/" + encodeURIComponent(article.replaceAll(" ", "_"));

/** The name as a button. A tap says what it refers to, and where that comes from. @param {Parameters<typeof campName>[0]} p @param {string} color */
export function campButton(p, color) {
  const team = campName(p, color);
  return team && h("button", {
    type: "button",
    class: "linkish team-camp",
    "aria-haspopup": "dialog",
    "data-k": "team-camp:" + color,
    text: team.name,
    onclick: () => {
      const close = modal([
        h("h3", { text: team.name }),
        h("p", { text: team.about }),
        team.article && h("p", {}, cite(`Wikipedia, “${team.article}”`, wiki(team.article))),
        h("div", { class: "row end" }, h("button", { class: "btn primary", text: "Close", onclick: () => close() })),
      ]);
    },
  });
}
