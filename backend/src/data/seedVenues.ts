import type { VenueCategory } from "../types.js";

/**
 * Seed London venues: well-known, real places with approximate coordinates (hand-curated, ~3-4 decimals).
 * Tagged source="seed" so they can be distinguished from (and replaced by) an OSM import.
 */
export interface SeedVenue {
  id: string;
  name: string;
  category: VenueCategory;
  lat: number;
  lon: number;
  area: string;
  address?: string;
}

const v = (id: string, name: string, category: VenueCategory, lat: number, lon: number, area: string): SeedVenue => ({ id: `seed:${id}`, name, category, lat, lon, area });

export const SEED_VENUES: SeedVenue[] = [
  // King's Cross / Bloomsbury
  v("dishoom-kings-cross", "Dishoom King's Cross", "restaurant", 51.5356, -0.1262, "King's Cross"),
  v("germain-kings-cross", "German Gymnasium", "restaurant", 51.5347, -0.1246, "King's Cross"),
  v("lincoln-lounge", "The Lincoln Lounge", "bar", 51.5315, -0.1240, "King's Cross"),
  v("scot-kc", "The Scottish Stores", "pub", 51.5312, -0.1232, "King's Cross"),
  v("blue-posts-kc", "The Blue Posts", "pub", 51.5322, -0.1247, "King's Cross"),
  v("granary-square", "Granary Square", "park", 51.5353, -0.1252, "King's Cross"),
  v("camley-street", "Camley Street Natural Park", "park", 51.5360, -0.1330, "King's Cross"),
  v("british-museum-cafe", "Great Court Restaurant, British Museum", "cafe", 51.5194, -0.1270, "Bloomsbury"),
  v("store-street-espresso", "Store Street Espresso", "cafe", 51.5210, -0.1318, "Bloomsbury"),
  v("lamb-bloomsbury", "The Lamb", "pub", 51.5222, -0.1227, "Bloomsbury"),
  v("brunswick-square", "Brunswick Square Gardens", "park", 51.5244, -0.1227, "Bloomsbury"),
  // Soho / Covent Garden / West End
  v("french-house", "The French House", "pub", 51.5130, -0.1321, "Soho"),
  v("dog-duck", "The Dog & Duck", "pub", 51.5150, -0.1332, "Soho"),
  v("bar-italia", "Bar Italia", "cafe", 51.5137, -0.1317, "Soho"),
  v("flat-white-soho", "Flat White", "cafe", 51.5136, -0.1358, "Soho"),
  v("mildreds", "Mildreds Soho", "restaurant", 51.5135, -0.1364, "Soho"),
  v("golden-square", "Golden Square", "park", 51.5113, -0.1357, "Soho"),
  v("lamb-flag", "The Lamb & Flag", "pub", 51.5118, -0.1248, "Covent Garden"),
  v("dishoom-covent-garden", "Dishoom Covent Garden", "restaurant", 51.5126, -0.1266, "Covent Garden"),
  v("monmouth-covent-garden", "Monmouth Coffee", "cafe", 51.5129, -0.1265, "Covent Garden"),
  v("rules", "Rules", "restaurant", 51.5112, -0.1233, "Covent Garden"),
  v("salisbury", "The Salisbury", "pub", 51.5110, -0.1272, "Covent Garden"),
  // Holborn / Farringdon / Clerkenwell / City
  v("princess-louise", "The Princess Louise", "pub", 51.5170, -0.1206, "Holborn"),
  v("sir-john-oldcastle", "Ye Olde Mitre", "pub", 51.5186, -0.1078, "Hatton Garden"),
  v("look-mum", "Look Mum No Hands!", "cafe", 51.5227, -0.1050, "Clerkenwell"),
  v("exmouth-market", "Exmouth Market", "restaurant", 51.5260, -0.1096, "Clerkenwell"),
  v("jerusalem-tavern", "Jerusalem Tavern", "pub", 51.5215, -0.1027, "Clerkenwell"),
  v("st-john", "St. JOHN", "restaurant", 51.5207, -0.1010, "Clerkenwell"),
  v("spa-fields", "Spa Fields", "park", 51.5252, -0.1090, "Clerkenwell"),
  v("ye-olde-cheshire-cheese", "Ye Olde Cheshire Cheese", "pub", 51.5142, -0.1072, "Fleet Street"),
  v("black-friar", "Black Friar", "pub", 51.5117, -0.1039, "Blackfriars"),
  v("posts-ec", "The Counting House", "pub", 51.5130, -0.0876, "Bank"),
  v("sky-garden", "Sky Garden", "bar", 51.5113, -0.0836, "Fenchurch Street"),
  // Shoreditch / Old Street / Hoxton
  v("book-clamp", "The Book Club", "bar", 51.5248, -0.0792, "Shoreditch"),
  v("queen-hoxton", "Queen of Hoxton", "bar", 51.5264, -0.0818, "Shoreditch"),
  v("dishoom-shoreditch", "Dishoom Shoreditch", "restaurant", 51.5245, -0.0768, "Shoreditch"),
  v("brick-lane-beigel", "Beigel Bake", "cafe", 51.5230, -0.0718, "Brick Lane"),
  v("cargo-shoreditch", "Cargo", "bar", 51.5253, -0.0785, "Shoreditch"),
  v("fox-anchor", "The Fox & Anchor", "pub", 51.5220, -0.1005, "Smithfield"),
  v("hoxton-square", "Hoxton Square", "park", 51.5282, -0.0808, "Hoxton"),
  v("shoreditch-park", "Shoreditch Park", "park", 51.5345, -0.0815, "Hoxton"),
  // South Bank / Borough / London Bridge / Bermondsey
  v("borough-market", "Borough Market", "restaurant", 51.5055, -0.0910, "Borough"),
  v("market-porter", "The Market Porter", "pub", 51.5052, -0.0910, "Borough"),
  v("monmouth-borough", "Monmouth Coffee Borough", "cafe", 51.5056, -0.0902, "Borough"),
  v("anchor-bankside", "The Anchor Bankside", "pub", 51.5070, -0.0927, "Bankside"),
  v("flat-iron-southwark", "Flat Iron Square", "bar", 51.5048, -0.0988, "Southwark"),
  v("bermondsey-beer-mile", "Bermondsey Beer Mile (Maltby Street)", "bar", 51.5007, -0.0745, "Bermondsey"),
  v("potters-fields", "Potters Fields Park", "park", 51.5043, -0.0790, "London Bridge"),
  v("southbank-centre", "Southbank Centre", "cafe", 51.5062, -0.1163, "South Bank"),
  v("royal-festival-hall-cafe", "Skylon", "restaurant", 51.5057, -0.1167, "South Bank"),
  // Camden / Angel / Islington
  v("lock-tavern", "The Lock Tavern", "pub", 51.5407, -0.1466, "Camden"),
  v("camden-market", "Camden Market", "restaurant", 51.5414, -0.1460, "Camden"),
  v("hawley-arms", "The Hawley Arms", "pub", 51.5393, -0.1456, "Camden"),
  v("regents-canal-camden", "Regent's Canal — Camden Lock", "park", 51.5412, -0.1462, "Camden"),
  v("angel-cafe", "Caravan Exmouth Market", "restaurant", 51.5262, -0.1087, "Exmouth Market"),
  v("chapel-market-angel", "The York", "pub", 51.5340, -0.1055, "Angel"),
  // Victoria / Westminster / Marylebone / Paddington
  v("green-park-park", "Green Park", "park", 51.5040, -0.1430, "Green Park"),
  v("st-james-park", "St James's Park", "park", 51.5025, -0.1340, "Westminster"),
  v("hyde-park", "Hyde Park", "park", 51.5073, -0.1657, "Hyde Park"),
  v("regents-park", "Regent's Park", "park", 51.5313, -0.1570, "Regent's Park"),
  v("churchill-arms", "The Churchill Arms", "pub", 51.5065, -0.1947, "Notting Hill"),
  v("victoria-tap", "The Cask & Glass", "pub", 51.4960, -0.1440, "Victoria"),
  v("marble-arch-cafe", "Fortnum's café", "cafe", 51.5084, -0.1383, "Piccadilly"),
  v("paddington-pub", "The Victoria", "pub", 51.5160, -0.1735, "Paddington"),
  v("marylebone-daunt", "Daunt Books Cafe", "cafe", 51.5198, -0.1533, "Marylebone"),
  // East / Canary Wharf / Greenwich / Stratford
  v("canary-wharf-roof", "Canary Wharf roof gardens", "park", 51.5055, -0.0195, "Canary Wharf"),
  v("bokan", "Boisdale of Canary Wharf", "restaurant", 51.5040, -0.0180, "Canary Wharf"),
  v("greenwich-park", "Greenwich Park", "park", 51.4769, 0.0005, "Greenwich"),
  v("trafalgar-tavern", "Trafalgar Tavern", "pub", 51.4845, -0.0085, "Greenwich"),
  v("greenwich-market", "Greenwich Market", "restaurant", 51.4816, -0.0090, "Greenwich"),
  v("victoria-park", "Victoria Park", "park", 51.5362, -0.0385, "Hackney"),
  v("hackney-broadway-market", "Broadway Market", "cafe", 51.5372, -0.0613, "London Fields"),
  v("london-fields", "London Fields", "park", 51.5411, -0.0610, "London Fields"),
  v("queen-elizabeth-olympic-park", "Queen Elizabeth Olympic Park", "park", 51.5430, -0.0150, "Stratford"),
  // South / South-west
  v("brixton-market", "Brixton Village", "restaurant", 51.4614, -0.1122, "Brixton"),
  v("dogstar", "Dogstar", "bar", 51.4615, -0.1138, "Brixton"),
  v("windrush-square", "Windrush Square", "park", 51.4615, -0.1150, "Brixton"),
  v("clapham-common-park", "Clapham Common", "park", 51.4550, -0.1520, "Clapham"),
  v("battersea-park", "Battersea Park", "park", 51.4790, -0.1570, "Battersea"),
  v("peckham-levels", "Peckham Levels", "bar", 51.4719, -0.0687, "Peckham"),
  v("richmond-park", "Richmond Park", "park", 51.4450, -0.2750, "Richmond"),
  v("hammersmith-dove", "The Dove", "pub", 51.4895, -0.2325, "Hammersmith"),
];
