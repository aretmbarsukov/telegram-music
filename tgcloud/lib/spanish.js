import { describeArtists } from './artists.js';
import { artistKeys, artistNames, memo, nameKey, scriptOf, splitNames, wordsAlone } from './songs.js';

/**
 * Whether a song is sung in Spanish. The letters of a title do not tell Spanish
 * from English or Portuguese, and what YouTube says about the language is often
 * missing or wrong. So YouTube, the singers and the words of the title vote.
 * Pure.
 */

/** Artists who sing nearly everything in Spanish. Shakira and others with songs in two languages do not belong here. */
const SINGERS = `
Bad Bunny, KAROL G, Quevedo, Feid, Ferxxo, Rauw Alejandro, Rosalía, Aitana, Anuel AA, Myke Towers, Ozuna, J Balvin, Romeo Santos, Peso Pluma, Bizarrap, Morat, Lola Indigo, Ana Mena, Omar Montes,
JC Reyes, Dellafuente, Maluma, Sebastián Yatra, Manuel Turizo, Beéle, Kapo, Blessd, Ryan Castro, Eladio Carrión, Omar Courtz, De La Rose, Young Miko, TINI, Maria Becerra, Nicki Nicole, Duki, Trueno,
Fuerza Regida, Natanael Cano, Junior H, Tito Double P, Grupo Frontera, Neton Vega, Luar La L, Hades66, Hades 66, Køddy G, El Bogueto, RVFV, Morad, Bad Gyal, Cyril Kamer, mvrk, Saiko, Cruz Cafuné, Cruzzi,
La Pantera, Lucho RK, Juseph, Abhir Hathi, C. Tangana, Rels B, Recycled J, Natos y Waor, SFDK, Kase.O, Nach, Delaossa, Beny Jr, Kidd Keo, Yung Beef, Soto Asa, Daviles de Novelda, Lérica, Danny Romero,
Abraham Mateo, Juan Magán, Sofía Reyes, Blas Cantó, Pol Granch, Ptazeta, Marc Seguí, Belén Aguilera, Nil Moliner, Sidecars, Viva Suecia, Arde Bogotá, Carolina Durante, Veintiuno, Siloé, Barry B, Judeline,
Ralphie Choo, Guitarricadelafuente, María José Llergo, Valeria Castro, Iñigo Quintero, Alvaro de Luna, Lia Kali, Sen Senra, Alizzz, Nathy Peluso, Rigoberta Bandini, Vetusta Morla, Love of Lesbian, Izal,
Dani Fernández, Taburete, Hombres G, Joaquín Sabina, Joan Manuel Serrat, Camarón de la Isla, Niña Pastori, India Martínez, El Barrio, Camela, Estopa, Melendi, Dani Martín, El Canto del Loco, Pereza, Leiva,
Héroes del Silencio, Mecano, Alejandro Sanz, Pablo Alborán, Manuel Carrasco, Antonio Orozco, David Bisbal, La Oreja de Van Gogh, Amaral, Fito y Fitipaldis, Extremoduro, Mägo de Oz, Marea, Ska-P, Los Yakis,
Daddy Yankee, Don Omar, Wisin, Yandel, Wisin y Yandel, Tego Calderón, Ivy Queen, Zion, Lennox, Zion y Lennox, Plan B, Chencho Corleone, Arcángel, De La Ghetto, Nicky Jam, J Alvarez, Farruko, Cosculluela,
Ñengo Flow, Jowell, Randy, Tito El Bambino, Alexis y Fido, Rakim y Ken-Y, Bryant Myers, Almighty, Noriel, Brytiago, Darell, Casper Mágico, Nio García, Lunay, Lyanno, Sech, Dalex, Justin Quiles,
Lenny Tavárez, Jhayco, Jhay Cortez, Jay Wheeler, Dei V, Yan Block, Clarent, Kris R, Alvaro Diaz, RaiNao, Villano Antillano, Tokischa, El Alfa, Rochy RD, Kiko El Crazy, Bulin 47, Residente, Calle 13, iLe,
Camilo, Carlos Vives, Juanes, Fonseca, Piso 21, Reik, Mike Bahía, Greeicy, Ovy On The Drums, Cris MJ, FloyyMenor, Jere Klein, Standly, Pailita, Polimá Westcoast, Paloma Mami, Mon Laferte,
Los Prisioneros, Los Bunkers, YSY A, Neo Pistea, Khea, Cazzu, Wos, Tiago PZK, LIT killah, Rusherking, Milo J, Dillom, CA7RIEL, Paco Amoroso, L-Gante, La Joaqui, Luck Ra, Q' Lokura, La K'onga, Ulises Bueno,
Abel Pintos, Soda Stereo, Gustavo Cerati, Charly García, Los Fabulosos Cadillacs, Los Auténticos Decadentes, Babasónicos, Andrés Calamaro, Fito Páez, Diego Torres, Emanero, Rombai, Los Piojos,
Xavi, Oscar Maydon, Gabito Ballesteros, Luis R Conriquez, Victor Mendivil, Chino Pacas, Codiciado, Clave Especial, Alfredo Olivas, Carín León, Christian Nodal, Ángela Aguilar, Pepe Aguilar, Eslabón Armado,
Grupo Firme, Vicente Fernández, Alejandro Fernández, Luis Miguel, Juan Gabriel, José José, Marco Antonio Solís, Los Bukis, Los Tigres del Norte, Banda MS, Calibre 50, Edén Muñoz, Julión Álvarez, Ivan Cornejo,
Kevin Kaarl, Latin Mafia, Humbe, Zoé, Café Tacvba, Molotov, Caifanes, Maná, Jesse y Joy, Ha*Ash, Belinda, Danna Paola, Thalía, Paulina Rubio, Gloria Trevi, RBD, Sin Bandera, Río Roma, Natalia Lafourcade,
Julieta Venegas, Santa Fe Klan, Alemán, Gera MX, Cartel de Santa, Bellakath, Dani Flow, Uzielito Mix, Yng Lvcas, Kenia Os, Carla Morrison, Los Ángeles Azules, Aventura, Prince Royce, Juan Luis Guerra,
Elvis Crespo, Marc Anthony, Víctor Manuelle, Gilberto Santa Rosa, Rubén Blades, Héctor Lavoe, Celia Cruz, Frankie Ruiz, Grupo Niche, Gente de Zona, Luis Fonsi, Chayanne, Carlos Rivera, Ricardo Arjona,
Ricardo Montaner, Mau y Ricky, Lasso, Chino y Nacho, Danny Ocean, Micro TDH, Canserbero, Akapellah, Neutro Shorty, Franco De Vita, Natti Natasha, Kany García, Pedro Capó, Manuel Medrano, Silvestre Dangond,
Diomedes Díaz, Binomio de Oro, Jessi Uribe, Yeison Jiménez, Rawayana, Elena Rose, La Factoría, Kevin Roldán, Reykon, Farina, La Sonora Dinamita, Rodolfo Aicardi`;

const WORDS = {
  /** One of these is enough. */
  es: /(?<!\p{L})(?:el|los|las|del|y|con|una|unos|mis|tus|sus|yo|eres|soy|somos|est[aá]s?|estoy|quier[oea]s?|contigo|conmigo|coraz[oó]n|noches?|mujer(?:es)?|nunca|siempre|donde|cuando|porque|pero|muy|hasta|desde|hoy|ayer|nadie|nada|todos?|todas|bes[oa]s?|bail[ae][rs]?|bailando|perreo|reguet[oó]n|reggaet[oó]n|corridos?|cumbia|bachata|fuego|cielo|bonit[oa]|lind[oa]|ni[nñ][oa]s?|coraz[oó]n|video\s?(?:clip)?\s+oficial|letra)(?!\p{L})/iu,
  /** These are in other languages too: it takes two. */
  latin: /(?<!\p{L})(?:mi|me|te|tu|de|la|que|se|lo|un|en|si|no|amor|vida|luna|sola?)(?!\p{L})/giu,
  en: /(?<!\p{L})(?:the|you|your|my|i|we|and|of|is|are|it|that|this|don['’]?t|can['’]?t|i['’]m|it['’]s|for|with|what|when|where|who|how|why|never|always|love|night|girl|boy|heart|all|like|from|in|to|be)(?!\p{L})/iu,
  pt: /(?<!\p{L})(?:voc[eê]|n[aã]o|meu|minha|teu|tua|pra|uma|pelo|ela|dele|dela|muito|clipe)(?!\p{L})/iu,
};
/** Letters only Spanish has among the big languages, and those it does not have. */
const SIGNS = { es: /[ñ¿¡áíóú]/iu, other: /[^\P{Script=Latin}a-záéíóúüñø]/iu };

const singers = new Set(splitNames(SINGERS.replace(/\s+/g, ' ')).map(nameKey));

/** What the names and the words say: above 0 for Spanish, below 0 for another language. */
const wordsSay = memo(({ title, channel }) => {
  const track = { title, channel };
  if (scriptOf(track) !== 'latin') return -9;
  const artists = artistKeys(track);
  // "Mau y Ricky" are in the list as one name, "Wisin & Yandel" are two in a title.
  const sings = artists.some(artist => singers.has(artist));
  const [main] = describeArtists(artistNames(track).slice(0, 1));
  const words = wordsAlone(track);
  const spanish = WORDS.es.test(words) || (words.match(WORDS.latin) ?? []).length >= 2;
  return (sings ? 3 : 0) + (main?.language && main.language !== 'es' ? -2 : 0)
    + (WORDS.pt.test(words) || SIGNS.other.test(title) ? -2 : SIGNS.es.test(title) ? 1 : 0)
    + (spanish ? 1 : WORDS.en.test(words) ? -1 : 0);
}, ({ title, channel }) => `${title}\n${channel}`);

/** `language`: what YouTube says, when it is known. `found`: the song comes from a source of Spanish songs, so only what speaks against it counts. */
export function isSpanish({ title, channel, language = null }, found = false) {
  const said = /^es/i.test(language ?? '') ? 2 : !language || /^(?:en|zxx|und)/i.test(language) ? 0 : -2;
  const vote = said + wordsSay({ title: title ?? '', channel: channel ?? '' }) - (/^en/i.test(language ?? '') ? 0.5 : 0);
  return found ? vote > -1 : vote > 0;
}
