/**
 * Curated Greater London transit hubs / neighbourhood centres used as meeting-area candidates.
 * Coordinates are approximate station/centre positions (WGS84, ~4 decimals); good enough for
 * area-level meeting spots and snapped to real stations/neighbourhoods (never river/motorway).
 */
export interface Hub {
  id: string;
  name: string;
  lat: number;
  lon: number;
  zone: number;
  kind: "station" | "area";
}

const h = (id: string, name: string, lat: number, lon: number, zone: number, kind: Hub["kind"] = "station"): Hub => ({ id, name, lat, lon, zone, kind });

export const LONDON_HUBS: Hub[] = [
  h("kings-cross", "King's Cross St Pancras", 51.5308, -0.1238, 1),
  h("euston", "Euston", 51.5282, -0.1337, 1),
  h("tottenham-court-road", "Tottenham Court Road (Soho)", 51.5165, -0.1304, 1),
  h("oxford-circus", "Oxford Circus", 51.5152, -0.1419, 1),
  h("bond-street", "Bond Street (Mayfair)", 51.5142, -0.1494, 1),
  h("leicester-square", "Leicester Square", 51.5113, -0.1281, 1),
  h("covent-garden", "Covent Garden", 51.5129, -0.1243, 1),
  h("piccadilly-circus", "Piccadilly Circus", 51.5101, -0.1342, 1),
  h("green-park", "Green Park", 51.5067, -0.1428, 1),
  h("charing-cross", "Charing Cross", 51.5074, -0.1277, 1),
  h("embankment", "Embankment", 51.5071, -0.1223, 1),
  h("westminster", "Westminster", 51.5010, -0.1254, 1),
  h("waterloo", "Waterloo", 51.5031, -0.1132, 1),
  h("london-bridge", "London Bridge", 51.5055, -0.0860, 1),
  h("borough", "Borough", 51.5011, -0.0943, 1),
  h("southwark", "Southwark", 51.5040, -0.1052, 1),
  h("bank", "Bank / Monument", 51.5133, -0.0886, 1),
  h("liverpool-street", "Liverpool Street", 51.5178, -0.0817, 1),
  h("moorgate", "Moorgate", 51.5186, -0.0886, 1),
  h("farringdon", "Farringdon", 51.5203, -0.1053, 1),
  h("barbican", "Barbican", 51.5204, -0.0979, 1),
  h("holborn", "Holborn", 51.5174, -0.1200, 1),
  h("russell-square", "Russell Square (Bloomsbury)", 51.5230, -0.1244, 1),
  h("baker-street", "Baker Street", 51.5226, -0.1571, 1),
  h("marylebone", "Marylebone", 51.5225, -0.1631, 1),
  h("paddington", "Paddington", 51.5154, -0.1755, 1),
  h("victoria", "Victoria", 51.4965, -0.1447, 1),
  h("tower-hill", "Tower Hill", 51.5101, -0.0766, 1),
  h("angel", "Angel (Islington)", 51.5322, -0.1058, 1),
  h("old-street", "Old Street", 51.5258, -0.0875, 1),
  h("shoreditch-high-street", "Shoreditch High Street", 51.5234, -0.0752, 1),
  h("whitechapel", "Whitechapel", 51.5194, -0.0612, 2),
  h("bethnal-green", "Bethnal Green", 51.5270, -0.0550, 2),
  h("elephant-castle", "Elephant & Castle", 51.4943, -0.1006, 1),
  h("vauxhall", "Vauxhall", 51.4861, -0.1233, 1),
  h("bermondsey", "Bermondsey", 51.4979, -0.0637, 2),
  h("canada-water", "Canada Water", 51.4980, -0.0497, 2),
  h("canary-wharf", "Canary Wharf", 51.5037, -0.0191, 2),
  h("north-greenwich", "North Greenwich", 51.5005, 0.0039, 2),
  h("greenwich", "Greenwich", 51.4780, -0.0149, 2),
  h("stratford", "Stratford", 51.5416, -0.0033, 2),
  h("hackney-central", "Hackney Central", 51.5472, -0.0557, 2),
  h("dalston-junction", "Dalston Junction", 51.5461, -0.0751, 2),
  h("highbury-islington", "Highbury & Islington", 51.5463, -0.1035, 2),
  h("finsbury-park", "Finsbury Park", 51.5642, -0.1065, 2),
  h("camden-town", "Camden Town", 51.5392, -0.1426, 2),
  h("kentish-town", "Kentish Town", 51.5507, -0.1404, 2),
  h("notting-hill-gate", "Notting Hill Gate", 51.5091, -0.1964, 1),
  h("shepherds-bush", "Shepherd's Bush", 51.5045, -0.2188, 2),
  h("hammersmith", "Hammersmith", 51.4923, -0.2236, 2),
  h("earls-court", "Earl's Court", 51.4914, -0.1940, 1),
  h("south-kensington", "South Kensington", 51.4941, -0.1738, 1),
  h("brixton", "Brixton", 51.4627, -0.1145, 2),
  h("stockwell", "Stockwell", 51.4723, -0.1228, 2),
  h("clapham-north", "Clapham North", 51.4649, -0.1299, 2),
  h("clapham-common", "Clapham Common", 51.4618, -0.1384, 2),
  h("clapham-junction", "Clapham Junction", 51.4642, -0.1702, 2),
  h("balham", "Balham", 51.4433, -0.1525, 3),
  h("peckham-rye", "Peckham Rye", 51.4700, -0.0694, 2),
  h("lewisham", "Lewisham", 51.4657, -0.0142, 2),
  h("deptford", "Deptford", 51.4791, -0.0260, 2),
  h("woolwich", "Woolwich", 51.4910, 0.0690, 4),
  h("tottenham-hale", "Tottenham Hale", 51.5883, -0.0602, 3),
  h("walthamstow-central", "Walthamstow Central", 51.5830, -0.0198, 3),
  h("wimbledon", "Wimbledon", 51.4215, -0.2064, 3),
  h("richmond", "Richmond", 51.4632, -0.3013, 4),
  h("ealing-broadway", "Ealing Broadway", 51.5150, -0.3017, 3),
  h("croydon", "East Croydon", 51.3762, -0.0926, 5),
  h("kingston", "Kingston", 51.4128, -0.3007, 6),
  h("harrow-on-the-hill", "Harrow-on-the-Hill", 51.5792, -0.3372, 5),
  h("bromley-south", "Bromley South", 51.4000, 0.0173, 4),
];
