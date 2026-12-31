// @ts-check
// The playlists for the classes on Train at home. They open in someone's own Spotify or Apple Music, and the class runs
// over them. To change one, paste its share link here, up to the question mark. A Spotify playlist has to be public.

/** @param {string} name @param {string} id */
const spotify = (name, id) => ({ app: "Spotify", name, url: "https://open.spotify.com/playlist/" + id });
/** @param {string} name @param {string} id */
const apple = (name, id) => ({ app: "Apple Music", name, url: "https://music.apple.com/us/playlist/" + id });

const HOUSE = spotify("Gay House Anthems", "3oMV0MMe0x1NAA13PKNGrY");
const PARTY = spotify("Pride Party", "6m044n8wYzaKq5nDVW0iKX");
const NINETIES = spotify("Queer 90s", "4t1GIaydc7iBaAY8oUo1yr");
const CHALET = spotify("Après Hours", "2tmwFBeCfcoyVCr2EOcCp1");
const PRIDE = apple("Pride Workout", "pride-workout/pl.96f0de7c726c4655a7b0ad13df1cc245");
const CLUB = apple("Pride: Cub Sport", "pride-cub-sport/pl.8685e3faa1f64eeab497a69ca4b8895d");
const DISCO = apple("Disco Essentials", "disco-essentials/pl.88cf86bb7a8f4b5d9feb7e393e5bbc73");
const YOGA = apple("Pure Yoga", "pure-yoga/pl.6e7eb6c06bcd40ec982e24d6af0cd59a");

/** @type {Record<string, { app: string, name: string, url: string }[]>} by class */
export const MUSIC = {
  bunny: [
    spotify("Après-Ski Party", "5UOHxmHtSmfnsGqGi4M6vw"),
    apple("Après-ski", "apr%C3%A8s-ski-vol-1/pl.cee7a6d2bfeb4c62ad2c01cb111e09b6"),
  ],
  chair: [PARTY, PRIDE],
  moguls: [NINETIES, PRIDE],
  powder: [CHALET, CLUB],
  diamond: [HOUSE, PRIDE],
  apres: [spotify("After-ski jazz house", "4px0X1go3UNElBFD9HMive"), YOGA],
  dark: [HOUSE, CLUB],
  stage: [spotify("50 Top Gay Anthems", "0S0X1EY5fNnmyLStgH6KB8"), PRIDE],
  counter: [NINETIES, PRIDE],
  tea: [spotify("Tea Dance", "7oGrkfNZgRodl1cTq2OzC6"), DISCO],
  eggs: [PARTY, DISCO],
  cold: [CHALET, YOGA],
};
