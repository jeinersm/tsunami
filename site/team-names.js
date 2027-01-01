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
Ghosts | White sheets, and the last three people you messaged on Grindr.
Prices of Salt | "The Price of Salt", the 1952 lesbian novel with a hopeful ending that became the movie "Carol".
Cricket Whites | Maurice and Alec play a match together in E. M. Forster's "Maurice", published in 1971.
Cloud Nines | Caryl Churchill's 1979 play, in which men play women, women play men and everyone is confused.
White Hankies | One color in the hanky code, the pocket signals of the 1970s. Ask an older gay.
Bianca Del Rios | The "Drag Race" winner with the sharpest tongue. "Bianca" is Italian for white.
White Tanks | The ribbed tank top, claimed by lesbians and gay men alike.
Gandalfs | Gandalf the White was played by Ian McKellen, who came out in 1988.
Like a Virgins | Madonna sang it in a white wedding dress at the first MTV Video Music Awards, in 1984.
Two Brides | One aisle, two white dresses.
Powdered Wigs | The fashion in 18th-century London, where gay men met in secret "molly houses".
Lilies | Oscar Wilde's flower, along with the sunflower. Cartoonists never let it go.
Foam Parties | A nightclub, a foam machine and no dry clothes.
White Diamonds | Elizabeth Taylor's perfume. Taylor also raised millions for AIDS research and care.
Harvey Milks | Harvey Milk, the San Francisco supervisor elected in 1977. Milk is white.
Vanillas | The opposite of kinky, and nothing to be ashamed of.
Polar Bears | In bear slang, a bear whose hair has gone white.
Tighty-Whities | White briefs, the star of many underwear parties.
Elsas | The snow queen whose "Let It Go" became a coming-out song for a lot of people.
Unicorns | White in the old tapestries, and the bi woman every couple says they're looking for.
Marilyns | The white dress over the subway grate, a drag standard.
Antinouses | Emperor Hadrian loved Antinous, and filled the Roman Empire with statues of him.
Pierrots | The white-faced clown David Bowie played in the "Ashes to Ashes" video.
Snowbirds | Northerners who winter in Palm Springs and Fort Lauderdale, two very gay towns.
White Tuxedos | Blues singer Gladys Bentley's famous outfit in 1920s and 1930s Harlem.
Frost Fairs | Virginia Woolf's Orlando falls in love on the frozen Thames, and later wakes up a woman.
Switches | Switch wears white in "The Matrix". The Wachowskis first planned a man in one world and a woman in the other.
Sailor Suits | Gay painter Charles Demuth made watercolors of sailors dancing together, and kept them private.
Betty Whites | Rose on "The Golden Girls", and a friend to gay fans for decades.
Angels | Tony Kushner's "Angels in America", where one comes through the ceiling.
Storms | The white-haired weather goddess of the X-Men, comics that many queer readers saw themselves in.
White Stripes | The middle of the trans flag, which Monica Helms designed in 1999.
Edmund Whites | The author of "A Boy's Own Story", a classic gay coming-of-age novel from 1982.
Heated Rivals | "Heated Rivalry", the hockey romance about two rivals who can't stay away from each other.
Warhol Wigs | Andy Warhol's silver-white wigs, now in a museum in Pittsburgh.
Candy Darlings | The platinum-blond trans actress and Warhol star in Lou Reed's "Walk on the Wild Side".
White Swans | Matthew Bourne's 1995 "Swan Lake" gave the swans to men in feathered trousers.
White Parties | The circuit party in Palm Springs where everyone wears white.
Tennis Whites | Billie Jean King and Martina Navratilova won 20 Wimbledon titles each, all in white.
Calla Lilies | Robert Mapplethorpe photographed them as carefully as he photographed men.
Ice Queens | Figure skaters, and a certain look across a bar.
Second Stripes | White is the second stripe of the nonbinary flag, for people with many or all genders.
Silver Foxes | Older, graying and very aware of it.
White Ties | Marlene Dietrich wore white tie and kissed a woman in "Morocco", in 1930.
Marble Davids | Michelangelo's statue. Michelangelo also wrote love poems to a young nobleman, Tommaso dei Cavalieri.
White Crows | The childhood nickname of Rudolf Nureyev, the ballet star who left the Soviet Union in 1961.
White Horses | The White Horse in Oakland, one of the oldest gay bars in the country.
Lab Coats | Dr. Magnus Hirschfeld opened the Institute for Sexual Science in Berlin in 1919.
Clutched Pearls | What a shocked queen reaches for.
White Towels | The full dress code at a bathhouse.
Snow Whites | Moved in with seven bachelors and asked no questions.
`,
    blue: `
Never Nudes | Tobias Fünke of "Arrested Development", in denim cutoffs and blue paint.
Little Mermaids | Hans Christian Andersen wrote it around the time a man he loved, Edvard Collin, got married.
Blue Pawprints | Drag queen Nina West sang at the Pride parade on "Blue's Clues & You!" in 2021.
Bigger Splashes | David Hockney's 1967 painting of a blue California pool.
Springboards | Greg Louganis won both diving golds at two Olympics in a row, in 1984 and 1988.
Ocean Vuongs | The poet who wrote the novel "On Earth We're Briefly Gorgeous".
Dorys | The blue fish voiced by Ellen DeGeneres.
Blue Crushes | The 2002 surfing movie that explained a lot to a lot of girls.
Tiny Dancers | Elton John's "blue jean baby".
Serenities | What blue stood for on the 1978 rainbow flag.
Blueboys | A gay magazine that started in 1974, named for Gainsborough's painting.
Double Denims | A denim shirt with jeans. Everyone at the bar noticed.
Indigo Girls | Amy Ray and Emily Saliers, who sing "Closer to Fine".
Club Tropicanas | Wham! filmed the video around a hotel pool in Ibiza. George Michael wore white Speedos.
Waves | Virginia Woolf's 1931 novel. Woolf loved the writer Vita Sackville-West.
Sapphires | Ruby and Sapphire got married on "Steven Universe" in 2018, a rare sight in a children's cartoon.
Stone Butches | Leslie Feinberg's 1993 novel, "Stone Butch Blues".
Bluebirds | They fly over the rainbow in Judy Garland's song.
Friends of Dorothy | An old code for gay. Dorothy wore blue gingham.
Village Sailors | The Village People made the "In the Navy" video on a real Navy ship.
Daxes | Jadzia Dax, in a blue science uniform, kissed a woman on "Deep Space Nine" in 1995.
Ma Raineys | The blues star who sang about dating women in "Prove It on Me Blues", in 1928.
Navy Hankies | In the hanky code, left pocket or right pocket matters a lot with this one.
Blue Hairs | With pronouns to match.
Blue Stars | Some lesbians in 1950s Buffalo had a small star tattooed on the wrist, where a watch could hide it. Later ones were often blue.
Bluestockings | Learned women of the 1700s, and a queer feminist bookstore in New York.
Warmest Colors | "Blue Is the Warmest Color", first a graphic novel by Jul Maroh.
501s | Levi's, worn tight: the uniform of 1970s Castro Street.
Sailor Neptunes | Half of a couple in "Sailor Moon". The first English version called them cousins.
Smalltown Boys | Bronski Beat's 1984 song about leaving home. The video starts trouble at a swimming pool.
Royal Blues | "Red, White & Royal Blue": the president's son falls for a British prince.
Blue Neighbourhoods | Troye Sivan's first album, from 2015.
Mystiques | The blue X-Men shape-shifter, whose great love is a woman named Destiny.
Blue Boxes | The TARDIS. Russell T Davies brought back "Doctor Who" after making "Queer as Folk".
A Trains | Billy Strayhorn, who lived openly as a gay man, wrote "Take the 'A' Train". On the map, it's blue.
Empresses of the Blues | Bessie Smith's title. Smith loved women as well as men.
Moonlights | The 2016 Best Picture winner, from a play called "In Moonlight Black Boys Look Blue".
Poseidons | The Greek god of the sea, who fell for a young man named Pelops.
Blue Angels | The 1930 film that made Marlene Dietrich a star, top hat and all.
Bi Lights | Pink, purple and blue lighting, film's way of hinting that someone is bi.
`,
    orange: `
Orange Hankies | In the hanky code, anything goes.
Bathhouse Bettes | Bette Midler got started singing at the Continental Baths, a gay bathhouse in New York.
Channel Oranges | Frank Ocean's 2012 album. Days before it came out, Ocean wrote about first loving a man.
Ziggy Stardusts | David Bowie's alien rock star, with a fiery red mullet.
Peaches | The fruit in "Call Me by Your Name". You know the scene.
International Oranges | The color of the Golden Gate Bridge, and not a bad drag name.
Velmas | The orange sweater in "Scooby-Doo". A 2022 movie finally gave Velma a crush on a woman.
Clownfish | Every one is born male, and the one in charge becomes female.
Leeloos | The orange-haired hero of "The Fifth Element", in bandages by Jean Paul Gaultier.
Dutch Oranges | The Netherlands was the first country where same-sex couples could marry, in 2001.
Ginger Minjes | The "Drag Race" star who won "All Stars" in 2025, and a self-described glamour toad.
Sunset Stripes | The oranges on the lesbian flag. One stands for independence.
Tangerines | The 2015 film about two trans women on Christmas Eve in Hollywood, shot on iPhones.
Apricots | In "Call Me by Your Name", Oliver shows off by explaining where the word comes from.
Only Fruits | "Oranges Are Not the Only Fruit", Jeanette Winterson's 1985 novel.
Ms. Frizzles | The teacher on "The Magic School Bus", voiced by Lily Tomlin.
Carrots | Gilbert's name for Anne of Green Gables. Anne preferred her "bosom friend" Diana.
Healers | What orange stood for on the 1978 rainbow flag.
Chuckys | The killer doll has a genderfluid child, and a gay creator, Don Mancini.
Jinkx Monsoons | The red-haired queen who won "Drag Race" twice.
Querelles | Fassbinder's last film, about a sailor, takes place in one endless orange sunset.
Litchfields | The prison in "Orange Is the New Black".
Juice Boycotts | In 1977 gay bars stopped serving orange juice, because its spokesperson, Anita Bryant, campaigned against gay rights.
Orange Aprons | Home Depot on a Saturday morning, which is also a lesbian social club.
Sunset Boulevards | Norma Desmond, ready for the close-up and for a hundred drag numbers.
Saffys | The sensible daughter, Saffron, on "Absolutely Fabulous".
Sanderson Sisters | "Hocus Pocus" put Bette Midler in an orange wig and drag queens in business for life.
Peaches Christs | The San Francisco drag queen who hosted "Midnight Mass" movie nights.
Mimosas | What makes drag brunch possible.
Williams of Orange | King William III, whose favorites at court kept the gossips busy.
Screwdrivers | Vodka and orange juice, or what's on a lesbian's key ring.
Hard Hats | The construction worker in the Village People.
Aperol Spritzes | The official drink of a gay vacation.
Torch Songs | Harvey Fierstein's "Torch Song Trilogy", which won the Tony for best play in 1983.
Firebirds | The 1910 ballet from the company run by Sergei Diaghilev, who loved the dancer Nijinsky.
Monarchs | An orange butterfly, and what José Sarria became in 1965, as Empress of San Francisco.
Spray Tans | Two coats before Pride.
Sunflowers | Oscar Wilde's favorite, until the jokes about it followed him across America.
`,
    black: `
Little Black Dresses | One for every drag queen's closet.
Tuxedos | Stormé DeLarverie wore one to host the Jewel Box Revue, a touring drag show, in the 1950s and 1960s.
Babadooks | The monster in a black top hat who became a gay icon in 2017, because of a joke on the internet.
Leather Jackets | The 1950s biker look that gay motorcycle clubs made their own.
Black Swans | The ballet thriller with Natalie Portman and Mila Kunis that many people watched twice.
Darkrooms | Harvey Milk ran a camera shop on Castro Street. There's also another kind.
Joan Jetts | Jett sang "Crimson and Clover" to a "her", and didn't change the word.
Morticias | The black gown every goth queen owns.
Ace Rings | A black ring on the right middle finger can mean someone is asexual.
Motorcycle Contingents | Women on motorcycles have led San Francisco's Pride parade since 1976.
Twelve Inches | The long version of a disco record. What did you think?
Black Hankies | The strictest color in the hanky code.
Carmillas | The lesbian vampire of an 1872 story, 25 years before "Dracula".
Nightwoods | Djuna Barnes's 1936 novel about women in love in Paris.
Drag Kings | A suit, a drawn-on mustache and a lot of confidence.
Hungers | "The Hunger", the 1983 film with Catherine Deneuve, Susan Sarandon and some very good curtains.
Sontag Streaks | Susan Sontag, who wrote "Notes on 'Camp'", had black hair with one white streak.
Blackouts | Justin Torres's novel, which won the 2023 National Book Award.
Harnesses | Folsom Street Fair, or a Tuesday.
Black Cats | The Black Cat in San Francisco, where José Sarria sang opera in drag in the 1950s.
Trinitys | Black leather and sunglasses in "The Matrix", made by two trans sisters.
Midnight Cowboys | The only X-rated film to win Best Picture, by the gay director John Schlesinger.
Smoky Eyes | Still there the next morning.
Top Hats | Nan King wears one on stage in Sarah Waters's "Tipping the Velvet".
Black Sheep | Every family has one. Ours has a whole team.
Sea Witches | Ursula in "The Little Mermaid" was drawn to look like the drag star Divine.
Lestats | The vampire in love with Louis, in Anne Rice's books and the TV show.
Catwomen | Eartha Kitt purred the part, and sang for gay crowds all her life.
Wednesdays | Christina Ricci's Wednesday Addams raised a generation of gay women.
Maltese Falcons | The black bird of San Francisco's best detective story, with the perfumed Joel Cairo after it.
Batwomen | Kate Kane, a lesbian superhero since 2006.
Blackbeards | The pirate who falls for a gentleman in "Our Flag Means Death".
Combat Boots | Worn to the protest and then to the party.
Black Sails | The pirate show that turned out to be a love story between men.
Vampire Lesbians | Charles Busch's play "Vampire Lesbians of Sodom" ran for five years off Broadway.
Eagles | The name of leather bars all over the world, including one on 12th Street.
Fishnets | Not for catching fish.
San Juniperos | The "Black Mirror" episode where two women get a happy ending.
Jolly Rogers | Anne Bonny and Mary Read, two women who sailed with the same pirate crew.
Frank-N-Furters | The corset, the heels and the lab in "The Rocky Horror Picture Show".
Elviras | The Mistress of the Dark. In 2021, Cassandra Peterson wrote about loving a woman for 19 years.
Bowler Hats | Sally Bowles in "Cabaret", from stories by Christopher Isherwood.
`,
    brown: `
Calamity Janes | Doris Day as a cowgirl, singing "Secret Love" in 1953. Gay fans made it an anthem.
Iced Coffees | Carried by gay men in every season, including snow.
Desert Hearts | The 1985 film about two women in Reno, one of the first lesbian films with a happy ending.
Thelmas and Louises | Two women, one dusty car and one kiss.
Tweeds | The dress code for a lesbian writer in the 1920s.
Lone Stars | The Lone Star Saloon on Harrison Street, a bear bar since 1989.
Squirrelfriends | RuPaul's name for the queens, who know how to hide their nuts.
Mustaches | Required on Castro Street in 1977, and back again.
Acoustic Guitars | Olivia Records, started by lesbians in 1973, and a hundred coffeehouse nights.
Catcher's Mitts | "A League of Their Own", and especially the 2022 series.
Hot Coffees | In 1966, a cup thrown at a police officer started the trans uprising at Compton's Cafeteria in the Tenderloin.
Birkenstocks | The lesbian sandal long before it was in fashion.
Beards | Facial hair, or the date you brought to fool your family.
Tool Belts | She brought her own.
Xenas | The warrior in brown leather, and her very close friend Gabrielle.
Gay Rodeos | The first one was held in Reno in 1976.
Lumberjacks | The flannel, the beard, the apartment in the city.
Carhartts | Brown work pants, worn by people who may or may not do that work.
Cubs | Bears, but younger.
Timberlands | Good for a job site or a first date.
Toklas Brownies | Alice B. Toklas, Gertrude Stein's partner, printed a recipe for hashish fudge in 1954.
Satyrs | A gay motorcycle club in Los Angeles that started in 1954.
Brownie Marys | Mary Rathbun baked cannabis brownies for AIDS patients at San Francisco General.
Hiking Boots | Every second lesbian dating profile.
Brokebacks | Two cowboys, one tent, 2005.
Fauns | Nijinsky's spotted costume in "Afternoon of a Faun" shocked Paris in 1912.
Otters | Like bears, but slimmer, and better in the water.
Priscillas | Two drag queens and a trans woman cross the Australian desert in a bus.
Redwoods | Guerneville, where gay San Francisco goes when it gets foggy.
Rita Mae Browns | The author of "Rubyfruit Jungle", the 1973 lesbian novel that everyone passed around.
Horse Girls | It was never about the horses. It was a little about the horses.
Brown Bears | Big, hairy and friendlier than they look.
Corduroys | They announce you before you arrive.
Brown Paper Wrappers | The gay magazine "ONE" won at the Supreme Court in 1958, and could be sent by mail.
Teddy Bears | Matching ones are a third-date gift.
Whiskey Neats | Ordered to impress the bartender.
Leather Sandals | Edward Carpenter, a gay writer in the 1880s, made his own and sold them to friends.
Cigar Smokers | Poet Amy Lowell smoked them in public, and wrote love poems to Ada Russell.
`,
    green: `
Naturals | Green stood for nature on the 1978 rainbow flag.
Cucumbers | Russell T Davies's 2015 TV series about gay men in Manchester.
Ramblers | The Ramble in Central Park, known for birdwatching and other hobbies.
Cherry Groves | Fire Island's other gay town, next door to the Pines.
Sissinghursts | The garden Vita Sackville-West planted. Sackville-West also wrote love letters to Virginia Woolf.
Leaves of Grass | Walt Whitman's life's work, with plenty of love between men.
Lokis | The trickster in green, who is bi and genderfluid.
Frogs and Toads | Arnold Lobel wrote the "Frog and Toad" books, and later came out to his family.
Ms. Greens | The green M&M, once photographed holding hands with the brown one.
Hunter Hankies | In the hanky code, this green is about daddies.
Foresters | Subaru's 1990s ads had license plates like "XENA LVR" for lesbian drivers.
Dolores Parks | The top corner of the park, known as the Gay Beach.
Elphabas | The green witch in "Wicked", whose best song partner is Glinda.
Calamuses | Walt Whitman's poems about loving men, named for a marsh plant.
Emerald Cities | What's at the end of the yellow brick road.
Queen Annes | Anne's close friend Sarah wanted power, and "The Favourite" has the details.
Shamrocks | Ireland was the first country to vote in marriage equality, in 2015.
Poison Ivys | Harley Quinn's girlfriend, at last.
Radical Faeries | Gay men who have gathered in the woods since 1979, often in skirts.
Aros | The aromantic flag is green, for the opposite of red roses.
Hulklings | A green Marvel hero who married another hero, Wiccan, in 2020.
Green Carnations | The story goes that Oscar Wilde had friends wear them to a play in 1892. They became a secret sign between gay men.
Ladies on Fire | Héloïse poses in a green dress in "Portrait of a Lady on Fire".
Matchas | Iced, with oat milk, on the way to therapy.
Mints | The Mint, a gay karaoke bar on Market Street.
Jarman Gardens | Filmmaker Derek Jarman grew a famous garden on a stony beach beside a power plant.
Shegos | Kim Possible's enemy. Fans saw something else.
Kale Salads | Ordered before the circuit party, regretted never.
Green Fairies | Absinthe, loved by the poets Verlaine and Rimbaud, who also loved each other.
Chartreuses | One of the three colors on the genderqueer flag.
Fried Green Tomatoes | Idgie and Ruth. The book is clearer about it than the movie.
Brats | Charli xcx's bright green summer of 2024.
Green Lanterns | Alan Scott, the first Green Lantern, came out in the comics.
Pines | The Pines, on Fire Island: trees, boardwalks and very small swimsuits.
Green Dresses | Keira Knightley wore the famous one. Drag queens have worn it ever since.
Monsteras | The houseplant in the background of every queer apartment.
Plant Parents | Forty houseplants and no plans for children.
Succulents | A gift that says "I like you, but we've only just met."
`,
  }).map(([color, text]) => [color, lines(text)]),
);
const SETS = sets(`
Chers | If you could turn back time, you'd still pick Cher.
Dollys | Dolly Parton likes to say that Dolly once entered a Dolly look-alike contest full of drag queens, and lost.
Gagas | "Born This Way", and a dress made of meat.
Madonnas | They borrowed "Vogue" from ballroom.

Annes | Anne Lister, who ran an estate, climbed mountains and wrote about women in a secret code.
Ladies of Llangollen | Two Irish women who ran away together in 1778 and became famous for it.
Chevaliers | The Chevalier d'Éon, a French spy and fencer who lived as a man and then as a woman.
Christinas | Queen Christina of Sweden, who gave up the crown in 1654 and left in men's clothes.

Saving Faces | Alice Wu's 2004 comedy about a surgeon, a dancer and a surprised mother in Queens.
Happy Togethers | Wong Kar-wai's 1997 film about two men from Hong Kong who keep breaking up in Argentina.
Wedding Banquets | Ang Lee's 1993 comedy about a fake marriage that gets out of hand.
Handmaidens | Park Chan-wook's 2016 film, in which two women outsmart everyone.

High Fives | Glenn Burke, a gay Dodger who was later an Oakland A, is often credited with the first one, in 1977.
Billie Jeans | Billie Jean King, who beat Bobby Riggs in 1973.
Renées | Renée Richards, who won the right to play the 1977 US Open as a trans woman.
Babes | Babe Didrikson Zaharias won Olympic medals, then golf titles, and lived with golfer Betty Dodd.

Duckwalks | One of the five elements of vogue.
Dips | The fall that ends a vogue performance. Ballroom's own name for it.
Catwalks | One of the five elements of vogue, all hips.
Tens | The top score at a ball: "Tens across the board."

Watermelon Women | Cheryl Dunye's 1996 film, the first feature directed by a Black lesbian.
Pariahs | Dee Rees's 2011 film about a Brooklyn teenager coming out.
Cleos | Queen Latifah's part in "Set It Off".
Shug Averys | The singer Celie loves in "The Color Purple".

Wire Hangers | Faye Dunaway's finest scene in "Mommie Dearest".
Baby Janes | Bette Davis and Joan Crawford, trapped in a house together.
Showgirls | The worst film of 1995, and a midnight favorite ever since.
Valley Dolls | "Valley of the Dolls", with a wig pulled off and flushed down a toilet.

Cockettes | The hippie drag troupe that did midnight shows in North Beach around 1970.
Sisters | The Sisters of Perpetual Indulgence, drag nuns who started in San Francisco in 1979.
Finocchios | Finocchio's, a drag nightclub on Broadway until 1999. Tourists came by the busload.
Imperial Courts | The drag royal family José Sarria started in San Francisco. It now has courts across North America.

Marshas | Marsha P. Johnson, who said the P stood for "pay it no mind".
Sylvias | Sylvia Rivera, who started a home for trans youth with Marsha P. Johnson in 1970.
Miss Majors | Miss Major Griffin-Gracy, who was at Stonewall and led trans people in San Francisco for years.
Stormés | Stormé DeLarverie, who watched over New York's lesbian bars into old age.

LaBeijas | Crystal LaBeija started the first ballroom house in New York around 1970.
Xtravaganzas | The all-Latino ballroom house that started in 1982.
Ninjas | The house of Willi Ninja, the godfather of voguing.
Duprees | Paris Dupree's house. Dupree's ball gave "Paris Is Burning" its name.

Death Drops | The drag move that ends flat on the floor. In ballroom it's called a dip.
Lip Syncs | For your life.
Wig Reveals | A wig under the wig.
Snatch Games | The celebrity impression round on "Drag Race".

Chavelas | Chavela Vargas, who wore a red poncho and sang love songs about women.
Juan Gabriels | The Mexican superstar who told a reporter, "What can be seen isn't asked."
Walter Mercados | The caped astrologer on Spanish TV, who wished everyone "mucho, mucho amor".
Fridas | Frida Kahlo, who loved men and women and painted it all.

Kikis | A good time with friends and gossip.
Teas | The gossip itself.
Shades | In "Paris Is Burning", Dorian Corey explains: "I don't tell you you're ugly."
Reads | The art of the insult. The library is open.

U-Hauls | What a lesbian brings to the second date.
Carabiners | Holds your keys, and your reputation.
Flannels | Soft, warm and a dead giveaway.
Potlucks | How lesbians have organized everything since 1970.

Ellies | The hero of "The Last of Us".
Korras | The Avatar, who walks off hand in hand with Asami.
Heartstoppers | Nick and Charlie, and all those little leaves.
Willows | The witch on "Buffy the Vampire Slayer" who fell for Tara.

Gay Games | Started in San Francisco in 1982 by Tom Waddell, an Olympic decathlete.
EuroGames | Europe's LGBTQ sports championships, since 1992.
IGLAs | The yearly LGBTQ+ championships for swimming, diving and water polo.
Outgames | The Gay Games' rival, which began in Montreal in 2006.

Garlic Breads | Better than sex, according to asexual people.
Cakes | Also better than sex, according to asexual people.
Dragons | The unofficial mascot of asexual people.
Aces | Short for asexual, and a very good card.

Crop Tops | For every body, at any temperature.
Jockstraps | Sports equipment, technically.
Short Shorts | A five-inch inseam is for church.
Paper Fans | The clack heard across the dance floor.

Achilleses | The best fighter in the "Iliad".
Patrocluses | The one Achilles loved.
Sacred Bands | An army unit in ancient Thebes made up of 150 male couples.
Amazons | Wonder Woman's people, and no men on the island.

Sylvesters | The San Francisco disco star who sang "You Make Me Feel (Mighty Real)".
Weather Girls | "It's Raining Men". They were also Sylvester's backup singers.
Cowleys | Patrick Cowley, the San Francisco synthesizer wizard behind "Menergy".
Mirror Balls | Broken glass that makes everyone look good.

Twin Peaks | The Castro bar that put in big clear windows in 1972, when gay bars hid.
Studs | The Stud, a San Francisco gay bar since 1966.
El Rios | The Mission bar with the patio, queer since 1978.
Esta Noches | San Francisco's gay Latino bar on 16th Street, until 2014.

Bonas | "Good" in Polari, the secret slang of gay men in Britain.
Zhooshes | To fix your hair or outfit, in Polari.
Fantabulosas | "Wonderful" in Polari.
Vadas | To look at someone, in Polari. As in, "Vada the bona eek."

Dorothys | Bea Arthur on "The Golden Girls". Arthur left money to a shelter for LGBTQ youth in New York.
Blanches | Rue McClanahan on "The Golden Girls". The name means white, whatever your cap says.
Roses | Betty White on "The Golden Girls", from St. Olaf.
Sophias | Estelle Getty on "The Golden Girls". Getty was first in "Torch Song Trilogy".

Pink Pony Clubs | Chappell Roan's song about dancing at a gay bar in West Hollywood.
Silk Chiffons | MUNA's 2021 song: "Life's so fun."
Padams | Kylie's 2023 hit. It can be a noun, a verb or a greeting.
Monteros | Lil Nas X slid down a pole to hell, and it went to number one.

Mattachines | One of the first lasting gay groups in the United States, started in 1950.
Bilitises | The Daughters of Bilitis, the first lesbian rights group in the country, started in San Francisco in 1955.
Vanguards | Queer street kids in the Tenderloin who organized in 1966, and swept the streets in protest.
Lavender Menaces | Lesbians who took over a feminist meeting in 1970, in matching purple shirts.

Cheerleaders | "But I'm a Cheerleader", the 1999 comedy.
Birdcages | Robin Williams and Nathan Lane at the best drag club in South Beach.
Hedwigs | "Hedwig and the Angry Inch", with the wig in a box.
Wong Foos | "To Wong Foo", with Wesley Snipes, Patrick Swayze and John Leguizamo in drag on a road trip.

Giovannis | "Giovanni's Room", James Baldwin's 1956 novel.
Barbary Lanes | The address in "Tales of the City", by Armistead Maupin.
Zamis | Audre Lorde's 1982 book about growing up, and about the women Lorde loved.
Dancers | "Dancer from the Dance", Andrew Holleran's 1978 novel of New York nightlife.

Shanes | The heartbreaker on "The L Word", with the haircut.
Bettes | The art director on "The L Word", with the suits.
Alices | The one who drew the Chart on "The L Word".
Danas | The tennis player on "The L Word". We're still upset.

Mauds | Maud's, a lesbian bar in Cole Valley from 1966 to 1989.
Amelias | Amelia's, a lesbian bar on Valencia Street from 1978 to 1991.
Pegs | Peg's Place, a lesbian bar in the Richmond District from the 1950s to the 1980s.
Wild Side Wests | The lesbian-owned bar in Bernal Heights, open since 1962.

Sally Rides | The first American woman in space. Her partner was Tam O'Shaughnessy.
Turings | Alan Turing, who helped break Nazi codes and imagined the computer.
Lynn Conways | The computer chip pioneer who was fired for being trans, then started again and did it all.
Ben Barreses | The Stanford brain scientist who spoke up for women in science, as a trans man.

Finger Guns | The traditional greeting of bisexual people.
Lemon Bars | The unofficial bisexual dessert, thanks to an advice column.
Bad Sitters | Bi people can't sit in a chair the normal way.
Cuffed Jeans | How bi people find each other.

They/Thems | One of you, or the whole team.
Euphorias | The feeling when your clothes, your name or your voice is finally right.
Chosen Names | The one that fits.
Chosen Families | The people who come to your practices.

Sapphos | The poet from the island of Lesbos. Yes, that's where the word comes from.
Audre Lordes | "Black, lesbian, mother, warrior, poet," as Lorde put it.
Mary Olivers | The poet of wild geese, who lived in Provincetown with Molly Malone Cook.
Adrienne Riches | The poet who wrote "Diving into the Wreck".

Rustins | Bayard Rustin, the gay man who organized the 1963 March on Washington.
Hansberrys | Lorraine Hansberry, who wrote "A Raisin in the Sun" and letters to a lesbian magazine.
Gittingses | Barbara Gittings, who got libraries to carry gay books and once ran a kissing booth.
Kamenys | Frank Kameny, an astronomer fired for being gay in 1957, who fought back for 50 years.
`);
const TRANS_HEROES = sets(`
Sylvia Rivera | Fought for trans people from the 1960s on, and started a home for trans youth in New York with Marsha P. Johnson.
Marsha P. Johnson | An activist and performer who was part of the Stonewall uprising, and looked after young people with nowhere to go.
Miss Major Griffin-Gracy | Was at Stonewall, then spent decades in the Bay Area standing up for trans women of color.
Felicia Elizondo | A regular at Compton's Cafeteria in the Tenderloin, who made sure San Francisco remembered the uprising there.

Christine Jorgensen | An American veteran whose transition made front pages in 1952, and who spoke about it openly for years.
Lou Sullivan | A San Francisco writer who brought trans men together, and showed the world that trans men can be gay.
Leslie Feinberg | The author of "Stone Butch Blues" and "Transgender Warriors".
Billy Tipton | A jazz pianist and bandleader who lived as a man for about 50 years.

Alan L. Hart | A doctor who used X-rays to find tuberculosis early, and saved many lives.
Michael Dillon | A British doctor who wrote about being trans in 1946, and later became a Buddhist monk.
Ben Barres | A Stanford brain scientist, and the first openly trans member of the National Academy of Sciences.
Lynn Conway | Helped change how computer chips are designed, after losing a job for being trans.

Jackie Shane | A soul singer who was a star in Toronto in the 1960s.
SOPHIE | A music producer who changed the sound of pop.
Cecilia Gentili | A New York activist, writer and actor who helped open a free clinic for sex workers.
Lorena Borjas | Looked after trans immigrants in Queens, New York, for years, and was known there as a mother to many.
`);
const LOST_TO_AIDS = sets(`
Sylvester | The San Francisco disco star who sang "You Make Me Feel (Mighty Real)". Died in 1988.
Patrick Cowley | The San Francisco musician who shaped the sound of gay dance floors. Died in 1982.
Bobbi Campbell | A San Francisco nurse, and the first person to say publicly that they had what we now call AIDS. Died in 1984.
Randy Shilts | The San Francisco reporter who wrote "And the Band Played On". Died in 1994.

Tom Waddell | The Olympic decathlete and doctor who started the Gay Games in San Francisco. Died in 1987.
Glenn Burke | The first Major League Baseball player to come out, and later a San Francisco softball player. Died in 1995.
Leonard Matlovich | The Air Force sergeant who came out on the cover of "Time" in 1975, to fight the military's ban. Died in 1988.
Pedro Zamora | Taught millions about HIV on "The Real World: San Francisco". Died in 1994, at 22.

Essex Hemphill | A poet who wrote about Black gay life and love. Died in 1995.
Marlon Riggs | The filmmaker who made "Tongues Untied". Died in 1994.
Alvin Ailey | The choreographer of "Revelations", who started the Alvin Ailey American Dance Theater. Died in 1989.
Assotto Saint | A Haitian-born poet, performer and publisher of Black gay writers. Died in 1994.

Keith Haring | The artist whose dancing figures filled subway stations and city walls. Died in 1990.
Félix González-Torres | An artist who made piles of candy for visitors to take. Died in 1996.
Howard Ashman | Wrote the words to the songs in "The Little Mermaid" and "Beauty and the Beast". Died in 1991.
Vito Russo | The author of "The Celluloid Closet", about gay people in the movies. Died in 1990.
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
