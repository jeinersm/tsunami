// @ts-check
// A playful LGBTQ+ name beside each cap color, and a line on what it refers to. Everyone at a practice sees the same names,
// because the day picks them. Two days in three the names play on the cap colors, each from its own color's list. On the
// third day they come from one set of four that go together. In the weeks of Trans Day of Remembrance and World AIDS Day,
// teams are named for people we remember. Each line is a name, then what it refers to. Check a fact before adding one.
import { modal } from "./app-state.js?v=__BUILD__";
import { h, isoDay } from "./view-helpers.js?v=__BUILD__";

const lines = (text) =>
  text.trim().split("\n").map((line) => {
    const [name, about] = line.split(" | ");
    return { name, about };
  });
const sets = (text) => text.trim().split("\n\n").map(lines);

const COLORS = Object.fromEntries(
  Object.entries({
    white: `
Ghosts | Guys who stop answering on Grindr.
Prices of Salt | The 1952 lesbian novel that became "Carol".
Cricket Whites | From the match in E. M. Forster's "Maurice".
Cloud Nines | Caryl Churchill's play where men play women.
White Hankies | One color in the 1970s hanky code.
Bianca Del Rios | The "Drag Race" winner. "Bianca" means white.
White Tanks | The ribbed tank top.
Gandalfs | Gandalf the White, played by Ian McKellen.
Like a Virgins | Madonna sang it in a wedding dress in 1984.
Two Brides | A lesbian wedding.
Powdered Wigs | The look in London's 18th-century molly houses.
Lilies | One of Oscar Wilde's favorite flowers.
Foam Parties | The nightclub kind.
White Diamonds | Elizabeth Taylor's perfume.
Harvey Milks | The San Francisco supervisor elected in 1977.
Vanillas | The opposite of kinky.
Polar Bears | In bear slang, a bear whose hair has gone white.
Tighty-Whities | White briefs.
Elsas | Her "Let It Go" became a coming-out song.
Unicorns | The bi woman every couple is looking for.
Marilyns | The white dress over the subway grate.
Antinouses | The young man Emperor Hadrian loved.
Pierrots | David Bowie's clown in "Ashes to Ashes".
Snowbirds | Northerners who winter in Palm Springs.
White Tuxedos | Blues singer Gladys Bentley's famous outfit.
Frost Fairs | Where Virginia Woolf's Orlando falls in love.
Switches | Switch wears white in "The Matrix".
Sailor Suits | From Charles Demuth's paintings of sailors.
Betty Whites | Rose on "The Golden Girls".
Angels | Tony Kushner's "Angels in America".
Storms | The white-haired weather goddess of the X-Men.
White Stripes | The middle of the trans flag.
Edmund Whites | The author of "A Boy's Own Story".
Heated Rivals | "Heated Rivalry", the gay hockey romance.
Warhol Wigs | Andy Warhol's silver-white wigs.
Candy Darlings | The platinum-blond trans actress and Warhol star.
White Swans | The male swans in Matthew Bourne's "Swan Lake".
White Parties | The all-white circuit party in Palm Springs.
Tennis Whites | What Billie Jean King and Martina Navratilova wore.
Calla Lilies | Robert Mapplethorpe's famous flower photos.
Ice Queens | Figure skaters.
Second Stripes | White is the nonbinary flag's second stripe.
Silver Foxes | Older gay men with gray hair.
White Ties | Marlene Dietrich wore one in "Morocco" in 1930.
Marble Davids | Michelangelo's statue.
White Crows | Ballet star Rudolf Nureyev's childhood nickname.
White Horses | One of the oldest gay bars in the country, in Oakland.
Lab Coats | For Dr. Magnus Hirschfeld's Berlin institute.
Clutched Pearls | What you do when you're shocked.
White Towels | What you wear at a bathhouse.
Snow Whites | The princess who lived with seven men.
`,
    blue: `
Never Nudes | Tobias Fünke of "Arrested Development".
Little Mermaids | The Hans Christian Andersen story.
Blue Pawprints | From the Pride parade on "Blue's Clues & You!"
Bigger Splashes | David Hockney's 1967 pool painting.
Springboards | For diver Greg Louganis.
Ocean Vuongs | The author of "On Earth We're Briefly Gorgeous".
Dorys | The blue fish voiced by Ellen DeGeneres.
Blue Crushes | The 2002 surfing movie.
Tiny Dancers | Elton John's "blue jean baby".
Serenities | What blue stood for on the 1978 rainbow flag.
Blueboys | A gay magazine that started in 1974.
Double Denims | A denim shirt with jeans.
Indigo Girls | Amy Ray and Emily Saliers, who sing "Closer to Fine".
Club Tropicanas | The Wham! video with the white Speedos.
Waves | Virginia Woolf's 1931 novel.
Sapphires | Ruby's wife on "Steven Universe".
Stone Butches | Leslie Feinberg's novel "Stone Butch Blues".
Bluebirds | They fly over the rainbow.
Friends of Dorothy | An old code for gay. Dorothy wore blue.
Village Sailors | The Village People's "In the Navy".
Daxes | Jadzia Dax, in blue on "Deep Space Nine".
Ma Raineys | The blues star who sang "Prove It on Me Blues".
Navy Hankies | A color in the hanky code.
Blue Hairs | Dyed hair, popular with queer people.
Blue Stars | A tattoo some lesbians wore in 1950s Buffalo.
Bluestockings | A queer feminist bookstore in New York.
Warmest Colors | "Blue Is the Warmest Color".
501s | The Levi's of 1970s Castro Street.
Sailor Neptunes | Half of a couple in "Sailor Moon".
Smalltown Boys | Bronski Beat's 1984 song about leaving home.
Royal Blues | "Red, White & Royal Blue".
Blue Neighbourhoods | Troye Sivan's first album, from 2015.
Mystiques | The blue X-Men shape-shifter.
Blue Boxes | The TARDIS from "Doctor Who".
A Trains | Billy Strayhorn wrote "Take the 'A' Train".
Empresses of the Blues | Blues singer Bessie Smith's title.
Moonlights | The 2016 Best Picture winner.
Poseidons | The Greek sea god, who loved Pelops.
Blue Angels | The film that made Marlene Dietrich a star.
Bi Lights | Pink, purple and blue lighting in movies.
`,
    orange: `
Orange Hankies | In the hanky code, it means anything goes.
Bathhouse Bettes | Bette Midler got started at a gay bathhouse.
Channel Oranges | Frank Ocean's 2012 album.
Ziggy Stardusts | David Bowie's red-haired alien rock star.
Peaches | The fruit in "Call Me by Your Name".
International Oranges | The color of the Golden Gate Bridge.
Velmas | The orange sweater in "Scooby-Doo".
Clownfish | They're all born male, and some become female.
Leeloos | The orange-haired hero of "The Fifth Element".
Dutch Oranges | First country with same-sex marriage, in 2001.
Ginger Minjes | The "All Stars" winner from 2025.
Sunset Stripes | The oranges on the lesbian flag.
Tangerines | The 2015 film about two trans women in Hollywood.
Apricots | Oliver's word in "Call Me by Your Name".
Only Fruits | "Oranges Are Not the Only Fruit".
Ms. Frizzles | Lily Tomlin on "The Magic School Bus".
Carrots | Gilbert's name for Anne of Green Gables.
Healers | What orange stood for on the 1978 rainbow flag.
Chuckys | The killer doll with a genderfluid child.
Jinkx Monsoons | The red-haired queen who won "Drag Race" twice.
Querelles | Fassbinder's last film, about a sailor.
Litchfields | The prison in "Orange Is the New Black".
Juice Boycotts | The 1977 gay boycott of Anita Bryant's juice.
Orange Aprons | Home Depot, a lesbian favorite.
Sunset Boulevards | The Norma Desmond movie.
Saffys | Saffron on "Absolutely Fabulous".
Sanderson Sisters | The witches in "Hocus Pocus".
Peaches Christs | The San Francisco drag queen.
Mimosas | The drag brunch drink.
Williams of Orange | King William III, rumored to love men.
Screwdrivers | Vodka and orange juice, or the tool.
Hard Hats | The Village People's construction worker.
Aperol Spritzes | The gay vacation drink.
Torch Songs | Harvey Fierstein's "Torch Song Trilogy".
Firebirds | The 1910 ballet from Diaghilev's company.
Monarchs | The butterfly, and Empress José Sarria.
Spray Tans | For Pride weekend.
Sunflowers | Oscar Wilde's favorite flower.
`,
    black: `
Little Black Dresses | A drag closet basic.
Tuxedos | Stormé DeLarverie's stage outfit.
Babadooks | The movie monster who became a gay icon.
Leather Jackets | The look of 1950s gay motorcycle clubs.
Black Swans | The Natalie Portman ballet thriller.
Darkrooms | Harvey Milk owned a camera shop.
Joan Jetts | Sang "Crimson and Clover" to a "her".
Morticias | Morticia Addams and the black dress.
Ace Rings | A black ring some asexual people wear.
Motorcycle Contingents | The women who lead San Francisco's Pride parade.
Twelve Inches | The long version of a disco record.
Black Hankies | One of the hanky code colors.
Carmillas | The lesbian vampire of an 1872 story.
Nightwoods | Djuna Barnes's 1936 novel.
Drag Kings | A suit and a drawn-on mustache.
Hungers | The 1983 vampire film with Catherine Deneuve.
Sontag Streaks | Susan Sontag's white streak in black hair.
Blackouts | Justin Torres's prizewinning 2023 novel.
Harnesses | Worn at the Folsom Street Fair.
Black Cats | Where José Sarria sang opera in drag.
Trinitys | Black leather in "The Matrix".
Midnight Cowboys | The only X-rated Best Picture winner.
Smoky Eyes | The eye makeup.
Top Hats | From Sarah Waters's "Tipping the Velvet".
Black Sheep | The odd one out in the family.
Sea Witches | Ursula, drawn to look like Divine.
Lestats | The vampire in love with Louis.
Catwomen | Eartha Kitt played the part.
Wednesdays | Christina Ricci's Wednesday Addams.
Maltese Falcons | The San Francisco detective story.
Batwomen | Kate Kane, a lesbian superhero since 2006.
Blackbeards | The pirate in "Our Flag Means Death".
Combat Boots | A lesbian classic.
Black Sails | The pirate show with a love story between men.
Vampire Lesbians | From Charles Busch's off-Broadway play.
Eagles | Leather bars all over the world.
Fishnets | The stockings.
San Juniperos | The "Black Mirror" love story.
Jolly Rogers | For pirates Anne Bonny and Mary Read.
Frank-N-Furters | From "The Rocky Horror Picture Show".
Elviras | The Mistress of the Dark.
Bowler Hats | Sally Bowles in "Cabaret".
`,
    brown: `
Calamity Janes | Doris Day's cowgirl, who sang "Secret Love".
Iced Coffees | The gay drink, even in winter.
Desert Hearts | The 1985 film about two women in Reno.
Thelmas and Louises | The 1991 road movie.
Tweeds | What lesbian writers wore in the 1920s.
Lone Stars | A bear bar on Harrison Street since 1989.
Squirrelfriends | What RuPaul calls the queens.
Mustaches | The 1970s Castro look.
Acoustic Guitars | For lesbian folk singers.
Catcher's Mitts | "A League of Their Own".
Hot Coffees | One was thrown to start the Compton's uprising.
Birkenstocks | The classic lesbian sandal.
Beards | A fake girlfriend or boyfriend.
Tool Belts | For lesbians who fix things.
Xenas | The warrior, and Gabrielle's close friend.
Gay Rodeos | The first one was held in Reno in 1976.
Lumberjacks | Flannel and a beard.
Carhartts | The brown work pants.
Cubs | Younger bears.
Timberlands | The tan work boots.
Toklas Brownies | From Alice B. Toklas's 1954 cookbook.
Satyrs | A gay motorcycle club that started in 1954.
Brownie Marys | Baked cannabis brownies for AIDS patients.
Hiking Boots | Lesbians love a hike.
Brokebacks | "Brokeback Mountain", from 2005.
Fauns | Nijinsky's spotted costume from 1912.
Otters | Slimmer, hairy gay men.
Priscillas | The drag queens' bus across Australia.
Redwoods | The trees around Guerneville.
Rita Mae Browns | The author of "Rubyfruit Jungle".
Horse Girls | Girls who love horses.
Brown Bears | Big, hairy gay men.
Corduroys | The brown pants.
Brown Paper Wrappers | The gay magazine "ONE" won the right to be mailed.
Teddy Bears | The soft kind of bear.
Whiskey Neats | Whiskey, no ice.
Leather Sandals | Gay writer Edward Carpenter made his own.
Cigar Smokers | For poet Amy Lowell, who smoked them in public.
`,
    green: `
Naturals | Green stood for nature on the first rainbow flag.
Cucumbers | Russell T Davies's 2015 series.
Ramblers | The Ramble in Central Park.
Cherry Groves | Fire Island's other gay town.
Sissinghursts | The garden Vita Sackville-West planted.
Leaves of Grass | Walt Whitman's life's work.
Lokis | The trickster in green, who is bi and genderfluid.
Frogs and Toads | Arnold Lobel's "Frog and Toad" books.
Ms. Greens | The green M&M.
Hunter Hankies | In the hanky code, it means daddies.
Foresters | The Subaru with the "XENA LVR" plates.
Dolores Parks | The park corner known as the Gay Beach.
Elphabas | The green witch in "Wicked".
Calamuses | Whitman's poems about loving men.
Emerald Cities | Where Dorothy is headed in Oz.
Queen Annes | The queen in "The Favourite".
Shamrocks | Ireland voted in marriage equality in 2015.
Poison Ivys | Harley Quinn's girlfriend.
Radical Faeries | Gay men gathering in the woods since 1979.
Aros | The aromantic flag is green.
Hulklings | The Marvel hero who married Wiccan.
Green Carnations | Oscar Wilde's secret sign, the story goes.
Ladies on Fire | "Portrait of a Lady on Fire".
Matchas | The green tea drink.
Mints | The Mint, a gay karaoke bar on Market Street.
Jarman Gardens | Filmmaker Derek Jarman's beach garden.
Shegos | The villain in "Kim Possible".
Kale Salads | Lunch before a circuit party.
Green Fairies | Absinthe, loved by Verlaine and Rimbaud.
Chartreuses | One of the three colors on the genderqueer flag.
Fried Green Tomatoes | The movie about Idgie and Ruth.
Brats | Charli xcx's bright green summer of 2024.
Green Lanterns | Alan Scott, the gay first Green Lantern.
Pines | The gay beach town on Fire Island.
Green Dresses | Keira Knightley's in "Atonement".
Monsteras | The houseplant.
Plant Parents | People with a lot of houseplants.
Succulents | The easy houseplant.
`,
  }).map(([color, text]) => [color, lines(text)]),
);
const SETS = sets(`
Chers | The singer of "Believe".
Dollys | Dolly Parton, the drag queen favorite.
Gagas | The singer of "Born This Way".
Madonnas | The singer of "Vogue".

Annes | Anne Lister, who kept a coded diary.
Ladies of Llangollen | Two women who ran away together in 1778.
Chevaliers | The Chevalier d'Éon, spy and fencer.
Christinas | The Swedish queen who gave up the crown.

Saving Faces | Alice Wu's 2004 comedy.
Happy Togethers | Wong Kar-wai's 1997 film.
Wedding Banquets | Ang Lee's 1993 comedy.
Handmaidens | Park Chan-wook's 2016 film.

High Fives | Often credited to gay ballplayer Glenn Burke.
Billie Jeans | Billie Jean King, who beat Bobby Riggs.
Renées | Renée Richards, who played the 1977 US Open.
Babes | Babe Didrikson Zaharias, Olympian and golfer.

Duckwalks | One of the five elements of vogue.
Dips | The fall that ends a vogue performance.
Catwalks | One of the five elements of vogue.
Tens | The top score at a ball: "Tens across the board."

Watermelon Women | Cheryl Dunye's 1996 film.
Pariahs | Dee Rees's 2011 film.
Cleos | Queen Latifah's part in "Set It Off".
Shug Averys | The singer Celie loves in "The Color Purple".

Wire Hangers | From "Mommie Dearest".
Baby Janes | "What Ever Happened to Baby Jane?"
Showgirls | The 1995 cult movie.
Valley Dolls | "Valley of the Dolls".

Cockettes | San Francisco's hippie drag troupe.
Sisters | The Sisters of Perpetual Indulgence.
Finocchios | A drag nightclub on Broadway until 1999.
Imperial Courts | The drag royal family José Sarria started.

Marshas | Marsha P. Johnson, of the Stonewall uprising.
Sylvias | Sylvia Rivera, who fought for trans people.
Miss Majors | Miss Major Griffin-Gracy, who was at Stonewall.
Stormés | Stormé DeLarverie, who guarded lesbian bars.

LaBeijas | Crystal LaBeija's pioneering ballroom house.
Xtravaganzas | The all-Latino ballroom house.
Ninjas | The house of Willi Ninja, the godfather of voguing.
Duprees | The house of Paris Dupree.

Death Drops | The drag move that ends flat on the floor.
Lip Syncs | How queens stay on "Drag Race".
Wig Reveals | A wig under the wig.
Snatch Games | The celebrity impression round on "Drag Race".

Chavelas | Chavela Vargas, who sang love songs about women.
Juan Gabriels | The Mexican superstar singer.
Walter Mercados | The caped astrologer on Spanish TV.
Fridas | Frida Kahlo, who loved men and women.

Kikis | A get-together to gossip.
Teas | Gossip.
Shades | A subtle insult.
Reads | An insult, done well.

U-Hauls | The joke that lesbians move in fast.
Carabiners | The lesbian key ring.
Flannels | The lesbian shirt.
Potlucks | The classic lesbian get-together.

Ellies | The hero of "The Last of Us".
Korras | The Avatar who walks off with Asami.
Heartstoppers | Nick and Charlie.
Willows | The witch on "Buffy the Vampire Slayer".

Gay Games | Started in San Francisco in 1982.
EuroGames | Europe's LGBTQ sports championships.
IGLAs | Our sport's yearly LGBTQ+ championships.
Outgames | The Gay Games' rival.

Garlic Breads | An asexual community joke.
Cakes | An asexual community symbol.
Dragons | An asexual community symbol.
Aces | Short for asexual.

Crop Tops | The short shirt.
Jockstraps | The underwear.
Short Shorts | The shorter the better.
Paper Fans | The ones people clack at circuit parties.

Achilleses | The best fighter in the "Iliad".
Patrocluses | The one Achilles loved.
Sacred Bands | Ancient Thebes's army of male couples.
Amazons | Wonder Woman's people.

Sylvesters | The San Francisco disco star.
Weather Girls | They sang "It's Raining Men".
Cowleys | Patrick Cowley, a San Francisco disco producer.
Mirror Balls | The disco ball.

Twin Peaks | The Castro bar with the big clear windows.
Studs | The Stud, a San Francisco gay bar since 1966.
El Rios | The Mission bar with the patio.
Esta Noches | The gay Latino bar on 16th Street.

Bonas | "Good" in Polari, old British gay slang.
Zhooshes | To fix your hair or outfit, in Polari.
Fantabulosas | "Wonderful" in Polari.
Vadas | To look at someone, in Polari.

Dorothys | Bea Arthur on "The Golden Girls".
Blanches | Rue McClanahan on "The Golden Girls".
Roses | Betty White on "The Golden Girls".
Sophias | Estelle Getty on "The Golden Girls".

Pink Pony Clubs | Chappell Roan's gay bar song.
Silk Chiffons | MUNA's 2021 song: "Life's so fun."
Padams | Kylie's 2023 hit.
Monteros | Lil Nas X's number one.

Mattachines | A gay group that started in 1950.
Bilitises | The country's first lesbian rights group.
Vanguards | Queer street kids in the 1966 Tenderloin.
Lavender Menaces | Lesbians who took over a 1970 feminist meeting.

Cheerleaders | "But I'm a Cheerleader", the 1999 comedy.
Birdcages | The drag club movie with Robin Williams.
Hedwigs | "Hedwig and the Angry Inch".
Wong Foos | "To Wong Foo", the drag road trip.

Giovannis | James Baldwin's "Giovanni's Room".
Barbary Lanes | The address in "Tales of the City".
Zamis | Audre Lorde's 1982 book.
Dancers | Andrew Holleran's "Dancer from the Dance".

Shanes | The heartbreaker on "The L Word".
Bettes | The art director on "The L Word".
Alices | The one who drew the Chart on "The L Word".
Danas | The tennis player on "The L Word".

Mauds | A lesbian bar in Cole Valley until 1989.
Amelias | A lesbian bar on Valencia Street until 1991.
Pegs | A lesbian bar in the Richmond District.
Wild Side Wests | The Bernal Heights bar, open since 1962.

Sally Rides | The first American woman in space.
Turings | Alan Turing, who helped break Nazi codes.
Lynn Conways | The trans computer chip pioneer.
Ben Barreses | The trans Stanford brain scientist.

Finger Guns | How bi people say hello.
Lemon Bars | The unofficial bisexual dessert.
Bad Sitters | The joke that bi people can't sit in a chair.
Cuffed Jeans | The bi way to wear jeans.

They/Thems | The pronouns.
Euphorias | Feeling right in your gender.
Chosen Names | The name you pick for yourself.
Chosen Families | The friends who become your family.

Sapphos | The poet from the island of Lesbos.
Audre Lordes | The poet and author of "Zami".
Mary Olivers | The poet of wild geese.
Adrienne Riches | The poet who wrote "Diving into the Wreck".

Rustins | The organizer of the 1963 March on Washington.
Hansberrys | The author of "A Raisin in the Sun".
Gittingses | Barbara Gittings, who got gay books into libraries.
Kamenys | Frank Kameny, fired for being gay in 1957.
`);
const TRANS_HEROES = sets(`
Sylvia Rivera | Fought for trans people from the 1960s on.
Marsha P. Johnson | An activist who was part of the Stonewall uprising.
Miss Major Griffin-Gracy | Spent decades standing up for trans women of color.
Felicia Elizondo | Made sure San Francisco remembered Compton's.

Christine Jorgensen | An American whose transition made front pages in 1952.
Lou Sullivan | A San Francisco writer who brought trans men together.
Leslie Feinberg | The author of "Stone Butch Blues".
Billy Tipton | A jazz pianist who lived as a man for decades.

Alan L. Hart | A doctor who helped find tuberculosis early.
Michael Dillon | A British doctor who wrote about being trans in 1946.
Ben Barres | A trans brain scientist at Stanford.
Lynn Conway | Helped change how computer chips are designed.

Jackie Shane | A soul singer who was a star in Toronto in the 1960s.
SOPHIE | A music producer who changed the sound of pop.
Cecilia Gentili | A New York activist, writer and actor.
Lorena Borjas | Looked after trans immigrants in Queens, New York.
`);
const LOST_TO_AIDS = sets(`
Sylvester | The San Francisco disco star. Died in 1988.
Patrick Cowley | The San Francisco dance musician. Died in 1982.
Bobbi Campbell | A San Francisco nurse and early AIDS activist. Died in 1984.
Randy Shilts | The author of "And the Band Played On". Died in 1994.

Tom Waddell | The founder of the Gay Games. Died in 1987.
Glenn Burke | The first Major League player to come out. Died in 1995.
Leonard Matlovich | The Air Force sergeant who fought the ban. Died in 1988.
Pedro Zamora | Taught millions about HIV on TV. Died in 1994.

Essex Hemphill | A poet of Black gay life. Died in 1995.
Marlon Riggs | The filmmaker who made "Tongues Untied". Died in 1994.
Alvin Ailey | The choreographer of "Revelations". Died in 1989.
Assotto Saint | A Haitian-born poet and publisher. Died in 1994.

Keith Haring | The artist with the dancing figures. Died in 1990.
Félix González-Torres | An artist who made piles of candy. Died in 1996.
Howard Ashman | The lyricist of "The Little Mermaid". Died in 1991.
Vito Russo | The author of "The Celluloid Closet". Died in 1990.
`);
export const TEAM_NAMES = { COLORS, SETS, TRANS_HEROES, LOST_TO_AIDS };

/**
 * The name for a cap color at a practice, or null for a color it doesn't use.
 * @param {{ start: number, raw: { team_colors?: string[] | null } }} p @param {string | null} color
 * @returns {{ name: string, about: string } | null}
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
    const { name, about } = remembered.of[(year + (remembered.since >> 1)) % remembered.of.length][place];
    return { name: "For " + name, about };
  }
  const third = Math.floor(day / 3), list = COLORS[color];
  const { name, about } = day % 3 && list
    ? list[(third * 2 + day % 3 - 1) % list.length]
    : SETS[third % SETS.length][place];
  return { name: "The " + name, about };
}

/** The name as a button. A tap says what it refers to. @param {Parameters<typeof campName>[0]} p @param {string} color */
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
        h("div", { class: "row end" }, h("button", { class: "btn primary", text: "Close", onclick: () => close() })),
      ]);
    },
  });
}
