// Catalogo de la Españolada (el Monopoly de la casa): plantilla del tablero (posiciones, colores y precios fijos, como
// el Monopoly clasico), los edificios de cada ciudad (se reparten al azar en su lado al empezar cada partida), las
// casillas especiales y las cartas de Suerte y Caja B. Las imagenes van en el frontend: public/assets/espanolada/.

// Precios y alquileres del Monopoly clasico. rent: sin casas, 1, 2, 3 y 4 casas, hotel.
const GROUPS = {
  brown: { color: '#8b4f2b', houseCost: 50, rents: [[2, 10, 30, 90, 160, 250], [4, 20, 60, 180, 320, 450]], prices: [60, 60] },
  lightblue: { color: '#a9dcf5', houseCost: 50, rents: [[6, 30, 90, 270, 400, 550], [6, 30, 90, 270, 400, 550], [8, 40, 100, 300, 450, 600]], prices: [100, 100, 120] },
  pink: { color: '#d93a96', houseCost: 100, rents: [[10, 50, 150, 450, 625, 750], [10, 50, 150, 450, 625, 750], [12, 60, 180, 500, 700, 900]], prices: [140, 140, 160] },
  orange: { color: '#f7941d', houseCost: 100, rents: [[14, 70, 200, 550, 750, 950], [14, 70, 200, 550, 750, 950], [16, 80, 220, 600, 800, 1000]], prices: [180, 180, 200] },
  red: { color: '#ed1b24', houseCost: 150, rents: [[18, 90, 250, 700, 875, 1050], [18, 90, 250, 700, 875, 1050], [20, 100, 300, 750, 925, 1100]], prices: [220, 220, 240] },
  yellow: { color: '#fef200', houseCost: 150, rents: [[22, 110, 330, 800, 975, 1150], [22, 110, 330, 800, 975, 1150], [24, 120, 360, 850, 1025, 1200]], prices: [260, 260, 280] },
  green: { color: '#1fb25a', houseCost: 200, rents: [[26, 130, 390, 900, 1100, 1275], [26, 130, 390, 900, 1100, 1275], [28, 150, 450, 1000, 1200, 1400]], prices: [300, 300, 320] },
  darkblue: { color: '#0072bb', houseCost: 200, rents: [[35, 175, 500, 1100, 1300, 1500], [50, 200, 600, 1400, 1700, 2000]], prices: [350, 400] },
};

const START_MONEY = 1500;
const GO_SALARY = 200;
const JAIL_FINE = 50;
const STATION_PRICE = 200;
const STATION_RENTS = [25, 50, 100, 200];
const UTILITY_PRICE = 150;

// Los 4 lados (de la salida en adelante): ciudad, sus dos grupos de color y las casillas de cada mitad
// (la del centro es siempre el edificio emblematico). 'p' = calle del grupo de esa mitad.
const SIDES = [
  { city: 'jerez', groups: ['brown', 'lightblue'], left: ['p', 'community', 'p', 'incomeTax'], right: ['p', 'chance', 'p', 'p'] },
  { city: 'sevilla', groups: ['pink', 'orange'], left: ['p', 'electric', 'p', 'p'], right: ['p', 'community', 'p', 'p'] },
  { city: 'barcelona', groups: ['red', 'yellow'], left: ['p', 'chance', 'p', 'p'], right: ['p', 'p', 'water', 'p'] },
  { city: 'madrid', groups: ['green', 'darkblue'], left: ['p', 'p', 'community', 'p'], right: ['chance', 'p', 'luxuryTax', 'p'] },
];

const CITIES = {
  jerez: { name: 'Jerez', accent: '#8b4f2b' },
  sevilla: { name: 'Sevilla', accent: '#d93a96' },
  barcelona: { name: 'Barcelona', accent: '#ed1b24' },
  madrid: { name: 'Madrid', accent: '#1fb25a' },
};

// Edificios de cada ciudad. model: tipo de modelo 3D que se construye en su parcela al comprarla.
const BUILDINGS = {
  jerez: [
    { id: 'jer-circuito', name: 'Circuito de Jerez', model: 'circuito' },
    { id: 'jer-alcazar', name: 'Alcázar de Jerez', model: 'castillo' },
    { id: 'jer-catedral', name: 'Catedral de Jerez', model: 'iglesia' },
    { id: 'jer-arte-ecuestre', name: 'Escuela de Arte Ecuestre', model: 'palacio' },
    { id: 'jer-arenal', name: 'Plaza del Arenal', model: 'plaza' },
    { id: 'jer-calle-larga', name: 'Calle Larga', model: 'tienda' },
    { id: 'jer-chapin', name: 'Estadio de Chapín', model: 'estadio' },
    { id: 'jer-sandeman', name: 'Bodegas Sandeman', model: 'bodega' },
    { id: 'jer-abastos', name: 'Mercado de Abastos', model: 'mercado' },
    { id: 'jer-zoo', name: 'Zoobotánico de Jerez', model: 'parque' },
    { id: 'jer-feria', name: 'Real de la Feria del Caballo', model: 'caseta' },
    { id: 'jer-tabanco', name: 'Tabanco El Pasaje', model: 'bar' },
  ],
  sevilla: [
    { id: 'sev-kebab-alcosa', name: 'Döner Kebab Alcosa', model: 'kebab' },
    { id: 'sev-occo', name: 'Discoteca OCCO', model: 'discoteca' },
    { id: 'sev-adaits', name: 'Instituto AdaIts', model: 'instituto' },
    { id: 'sev-ayuntamiento', name: 'Ayuntamiento de Sevilla', model: 'ayuntamiento' },
    { id: 'sev-santa-justa', name: 'Estación de Santa Justa', model: 'estacion' },
    { id: 'sev-plaza-espana', name: 'Plaza de España', model: 'palacio' },
    { id: 'sev-torre-oro', name: 'Torre del Oro', model: 'torre' },
    { id: 'sev-setas', name: 'Las Setas', model: 'moderno' },
    { id: 'sev-villamarin', name: 'Benito Villamarín', model: 'estadio' },
    { id: 'sev-pizjuan', name: 'Sánchez-Pizjuán', model: 'estadio' },
    { id: 'sev-puente-triana', name: 'Puente de Triana', model: 'puente' },
    { id: 'sev-macarena', name: 'Basílica de la Macarena', model: 'iglesia' },
  ],
  barcelona: [
    { id: 'bcn-camp-nou', name: 'Camp Nou', model: 'estadio' },
    { id: 'bcn-ramblas', name: 'Las Ramblas', model: 'tienda' },
    { id: 'bcn-batllo', name: 'Casa Batlló', model: 'moderno' },
    { id: 'bcn-pedrera', name: 'La Pedrera', model: 'moderno' },
    { id: 'bcn-boqueria', name: 'Mercat de la Boqueria', model: 'mercado' },
    { id: 'bcn-park-guell', name: 'Park Güell', model: 'parque' },
    { id: 'bcn-glories', name: 'Torre Glòries', model: 'oficinas' },
    { id: 'bcn-montjuic', name: 'Castell de Montjuïc', model: 'castillo' },
    { id: 'bcn-arc-triomf', name: 'Arc de Triomf', model: 'puerta' },
    { id: 'bcn-barceloneta', name: 'Chiringuito de la Barceloneta', model: 'bar' },
    { id: 'bcn-palau-musica', name: 'Palau de la Música', model: 'palacio' },
    { id: 'bcn-parlament', name: 'Parlament de Catalunya', model: 'ayuntamiento' },
  ],
  madrid: [
    { id: 'mad-sol', name: 'Puerta del Sol', model: 'ayuntamiento' },
    { id: 'mad-bernabeu', name: 'Santiago Bernabéu', model: 'estadio' },
    { id: 'mad-palacio-real', name: 'Palacio Real', model: 'palacio' },
    { id: 'mad-gran-via', name: 'Gran Vía', model: 'oficinas' },
    { id: 'mad-kio', name: 'Torres KIO', model: 'oficinas' },
    { id: 'mad-retiro', name: 'Parque del Retiro', model: 'parque' },
    { id: 'mad-cibeles', name: 'Palacio de Cibeles', model: 'palacio' },
    { id: 'mad-congreso', name: 'Congreso de los Diputados', model: 'ayuntamiento' },
    { id: 'mad-metropolitano', name: 'Metropolitano', model: 'estadio' },
    { id: 'mad-san-miguel', name: 'Mercado de San Miguel', model: 'mercado' },
    { id: 'mad-cuatro-torres', name: 'Cuatro Torres', model: 'oficinas' },
    { id: 'mad-plaza-mayor', name: 'Plaza Mayor', model: 'plaza' },
  ],
};

// Edificio emblematico de cada ciudad: la casilla del centro de su lado (hace de estacion).
const EMBLEMS = {
  jerez: { id: 'jer-tio-pepe', name: 'Bodegas Tío Pepe', model: 'tio-pepe' },
  sevilla: { id: 'sev-giralda', name: 'La Giralda', model: 'giralda' },
  barcelona: { id: 'bcn-sagrada-familia', name: 'Sagrada Família', model: 'sagrada-familia' },
  madrid: { id: 'mad-puerta-alcala', name: 'Puerta de Alcalá', model: 'puerta-alcala' },
};

// Casillas especiales (esquinas, impuestos, servicios y las de carta).
const SPECIAL = {
  go: { name: 'Salida', subtitle: `Cobra ${GO_SALARY} € (lo que te deja Hacienda)` },
  jail: { name: 'Soto del Real', subtitle: 'Solo de visita… de momento' },
  parking: { name: 'Aparcar en doble fila', subtitle: 'Aquí no multa ni Dios' },
  goToJail: { name: 'Te pilla Hacienda', subtitle: 'Directo a Soto del Real' },
  incomeTax: { name: 'Hacienda somos todos', subtitle: 'Paga 200 €', amount: 200 },
  luxuryTax: { name: 'Viaje a Andorra', subtitle: 'Paga 100 € (los streamers no)', amount: 100 },
  electric: { name: 'La factura de la luz', subtitle: 'Ahora en tramo punta' },
  water: { name: 'Aigües de Barcelona', subtitle: 'El agua del grifo, a precio de cava' },
  chance: { name: 'Suerte', subtitle: 'Coge una carta' },
  community: { name: 'Caja B', subtitle: 'Coge un sobre' },
};

// Cartas. effect: money (+/- euros), each (de/a cada jugador), move (a una casilla), back (casillas atras),
// jail, jailFree, repairs (por casa y por hotel).
const CHANCE = [
  { text: 'Te nombran asesor de un ministerio sin saber hacer la O con un canuto. Avanza hasta la Salida y cobra 200 €.', effect: { type: 'move', target: 'go' } },
  { text: 'Un streamer te invita a Andorra a "tributar menos". Ve al edificio emblemático más cercano. Si tiene dueño, paga el doble.', effect: { type: 'move', target: 'nearest-emblem', doubleRent: true } },
  { text: 'Te escapas a Madrid a ver a tu "amigo" el comisionista. Avanza hasta la última calle del tablero.', effect: { type: 'move', target: 'last-property' } },
  { text: 'Te vas de Erasmus a Barcelona a "aprender catalán". Avanza a la primera calle de Barcelona.', effect: { type: 'move', target: 'first-of-side-2' } },
  { text: 'Te contratan en una eléctrica por ser cuñado del consejero. Ve al servicio más cercano y, si tiene dueño, paga 10 veces los dados.', effect: { type: 'move', target: 'nearest-utility' } },
  { text: 'El emérito te regala un safari en Botsuana. Paga 150 € de la escopeta.', effect: { type: 'money', amount: -150 } },
  { text: 'Te sale bien una preferente (¿cómo?). Cobra 50 €.', effect: { type: 'money', amount: 50 } },
  { text: 'Hacienda descubre tu cuenta en Suiza. Ve a Soto del Real sin pasar por la Salida.', effect: { type: 'jail' } },
  { text: 'Un juez amigo te archiva la causa. Sales de la cárcel gratis (guárdate esta carta).', effect: { type: 'jailFree' } },
  { text: 'Te pillan grabando un TikTok en mitad de la Gran Vía. Retrocede 3 casillas.', effect: { type: 'back', steps: 3 } },
  { text: 'Inspección de obra: tus casas son de aluminosis. Paga 25 € por casa y 100 € por hotel.', effect: { type: 'repairs', house: 25, hotel: 100 } },
  { text: 'Multa por ir a 121 km/h huyendo de una pareja de la Guardia Civil. Paga 15 €.', effect: { type: 'money', amount: -15 } },
  { text: 'Te eligen presidente de la comunidad de vecinos. Paga 50 € a cada jugador por los "gastos de representación".', effect: { type: 'each', amount: -50 } },
  { text: 'Vence tu sobre de la Gürtel. Cobra 150 €.', effect: { type: 'money', amount: 150 } },
  { text: 'Te haces viral por pegarte con un patinete. Ve a La Giralda a pedir perdón a la Virgen.', effect: { type: 'move', target: 'emblem-1' } },
  { text: 'Tu cripto "segura" se va a cero. Paga 100 €.', effect: { type: 'money', amount: -100 } },
];

const COMMUNITY = [
  { text: 'Error del banco a tu favor (rescatado con dinero público, por supuesto). Cobra 200 €.', effect: { type: 'money', amount: 200 } },
  { text: 'Avanza hasta la Salida y cobra 200 €, como un ERE pero legal.', effect: { type: 'move', target: 'go' } },
  { text: 'Factura del dentista de la Seguridad Social privada. Paga 50 €.', effect: { type: 'money', amount: -50 } },
  { text: 'Vendes tus acciones de Bankia justo antes de que salga en las noticias. Cobra 50 €.', effect: { type: 'money', amount: 50 } },
  { text: 'Tu cuñado conoce a alguien en el juzgado. Sales de la cárcel gratis (guárdate esta carta).', effect: { type: 'jailFree' } },
  { text: 'Te pilla Villarejo con una grabadora. Ve a Soto del Real sin pasar por la Salida.', effect: { type: 'jail' } },
  { text: 'Cobras la paga extra en sobres de Bárcenas. Cobra 100 €.', effect: { type: 'money', amount: 100 } },
  { text: 'Hacienda te devuelve 20 € de la renta. No te lo gastes todo en cañas.', effect: { type: 'money', amount: 20 } },
  { text: 'Es tu cumpleaños y montas un botellón. Cobra 10 € de cada jugador.', effect: { type: 'each', amount: 10 } },
  { text: 'Te toca la lotería de Navidad (como a Fabra, siete veces). Cobra 100 €.', effect: { type: 'money', amount: 100 } },
  { text: 'Lista de espera del hospital: pagas la privada. Paga 100 €.', effect: { type: 'money', amount: -100 } },
  { text: 'Matrícula del máster de Cifuentes. Paga 50 €.', effect: { type: 'money', amount: -50 } },
  { text: 'Cobras 25 € por "asesorar" a una fundación de un partido.', effect: { type: 'money', amount: 25 } },
  { text: 'El ayuntamiento levanta tu calle por tercera vez este año. Paga 40 € por casa y 115 € por hotel.', effect: { type: 'repairs', house: 40, hotel: 115 } },
  { text: 'Quedas segundo en un concurso de belleza de Telecinco. Cobra 10 €.', effect: { type: 'money', amount: 10 } },
  { text: 'Heredas de un tío que tenía una herencia en Andorra (como Pujol). Cobra 100 €.', effect: { type: 'money', amount: 100 } },
];

module.exports = {
  GROUPS,
  SIDES,
  CITIES,
  BUILDINGS,
  EMBLEMS,
  SPECIAL,
  CHANCE,
  COMMUNITY,
  START_MONEY,
  GO_SALARY,
  JAIL_FINE,
  STATION_PRICE,
  STATION_RENTS,
  UTILITY_PRICE,
};
