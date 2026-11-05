// Circuitos de la Carrera y su geometria. Cada pista sale de una imagen de referencia: su linea central (medida
// sobre la imagen, en pixeles) se escala al mundo, se suaviza un poco y se mide (distancia recorrida en cada punto).
// Ademas: cruces consigo misma (la pasada posterior va por un puente), muros (los de la imagen, el marco o los que
// rodean la pista), lagos (caer al agua devuelve a la carretera) y puntos de control.

export type ThemeId = 'circuit' | 'forest' | 'lakes' | 'sketch';
export type Point = [number, number];

export interface TrackDefinition {
  id: string;
  name: string;
  /** Aspecto (colores del suelo, la carretera, los muros...). */
  theme: ThemeId;
  laps: number;
  /** Linea central en pixeles de la imagen de referencia, desde la meta y en el sentido de la carrera. */
  points: Point[];
  /** Unidades del mundo por pixel de la imagen. */
  scale: number;
  /** Ancho de la carretera (unidades del mundo). */
  width: number;
  /** Suavizado de la linea central (radio en puntos y pasadas). */
  smoothing?: [number, number];
  /** Tamano de la imagen (pixeles): su borde es un muro, `frameInset` pixeles hacia dentro. */
  frame?: Point;
  frameInset?: number;
  /** Zonas de cesped cerradas por muros (poligonos en pixeles). */
  infields?: Point[][];
  /** Muros sueltos (lineas en pixeles). */
  walls?: Point[][];
  /** Lagos (poligonos en pixeles). */
  water?: Point[][];
  /** Muros que rodean la pista (y separan los tramos que pasan cerca) a esta distancia del borde, en anchos de carretera. */
  fence?: number;
}

export interface Bridge {
  /** Tramo de arriba (indices de la linea central, puede dar la vuelta al final). */
  from: number;
  to: number;
  /** Tramo de abajo (para la sombra del puente). */
  lowerFrom: number;
  lowerTo: number;
  at: Point;
}

export interface Track {
  definition: TrackDefinition;
  laps: number;
  /** Linea central muestreada cada STEP unidades. */
  xs: Float64Array;
  ys: Float64Array;
  /** Distancia recorrida desde la salida en cada punto. */
  distances: Float64Array;
  /** Direccion (radianes) de la carretera en cada punto. */
  angles: Float64Array;
  /** 1 si el punto va por encima de un puente. */
  upper: Uint8Array;
  /** 1 si el punto va sobre el agua (puente de madera). */
  overWater: Uint8Array;
  /** 1 si el punto tiene barandillas (puentes): no se puede salir de la carretera. */
  railed: Uint8Array;
  length: number;
  width: number;
  bridges: Bridge[];
  /** Puntos de control (indices de la linea central), en el orden en que hay que pasarlos en cada vuelta. */
  checkpoints: number[];
  /** Muros como segmentos (ax, ay, bx, by seguidos) y, por casillas, que segmentos hay cerca. */
  walls: Float64Array;
  wallCells: Map<number, number[]>;
  /** Para dibujar: muros sueltos y los que rodean la pista (lineas), zonas cerradas, lagos y el marco. */
  wallLines: Point[][];
  fenceLines: Point[][];
  infields: Point[][];
  water: Point[][];
  frame: { minX: number; minY: number; maxX: number; maxY: number } | null;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

const STEP = 10;
// Un punto de control mas o menos cada tanto recorrido (y nunca en un puente ni debajo de uno).
const CHECKPOINT_SPACING = 1600;
/** Casillas del indice de muros (unidades del mundo). */
const WALL_CELL = 256;
const ROAD_WIDTH = 170;

export const TRACKS: TrackDefinition[] = [
  {
    // Circuito gris con zonas de cesped amuralladas (como el de la imagen 1): recta de meta a la derecha hacia arriba.
    id: 'autodromo',
    name: 'Autódromo',
    theme: 'circuit',
    laps: 5,
    scale: ROAD_WIDTH / 81,
    width: ROAD_WIDTH,
    smoothing: [5, 3],
    frame: [1024, 1024],
    frameInset: 7,
    infields: [
      [[170, 160], [268, 160], [268, 380], [686, 380], [686, 418], [812, 418], [812, 812], [742, 812], [742, 490], [268, 490], [268, 588], [175, 588], [175, 660], [138, 660], [138, 553], [170, 553]],
      [[738, 0], [1024, 0], [1024, 158], [738, 158]],
      [[0, 873], [477, 873], [477, 1024], [0, 1024]],
    ],
    points: [
      [936, 554], [936, 532], [936, 510], [935, 488], [933, 466], [931, 444], [925, 423], [911, 406], [893, 393], [874, 383],
      [855, 372], [836, 362], [816, 352], [796, 342], [777, 332], [757, 322], [737, 312], [718, 302], [698, 293], [678, 283],
      [658, 273], [639, 263], [619, 253], [599, 244], [580, 234], [560, 224], [540, 214], [521, 204], [501, 194], [481, 184],
      [462, 175], [442, 165], [422, 155], [403, 145], [383, 135], [363, 125], [344, 116], [323, 107], [303, 98], [284, 88],
      [263, 80], [242, 73], [221, 70], [199, 70], [177, 73], [156, 80], [137, 91], [120, 105], [106, 122], [97, 142],
      [90, 163], [85, 184], [80, 206], [80, 228], [79, 250], [79, 272], [79, 294], [79, 316], [79, 338], [79, 360],
      [79, 382], [79, 404], [79, 426], [79, 448], [79, 470], [79, 492], [79, 514], [79, 536], [80, 557], [80, 579],
      [79, 601], [80, 623], [83, 645], [84, 667], [87, 689], [94, 710], [109, 725], [131, 730], [153, 729], [174, 724],
      [194, 715], [215, 708], [235, 700], [255, 690], [275, 680], [294, 670], [314, 660], [334, 650], [353, 641], [373, 631],
      [393, 621], [413, 612], [433, 603], [452, 593], [473, 585], [495, 583], [517, 585], [537, 594], [553, 608], [565, 627],
      [576, 646], [586, 665], [596, 685], [606, 704], [616, 724], [626, 744], [635, 763], [645, 783], [655, 803], [665, 822],
      [676, 841], [686, 861], [700, 878], [718, 891], [737, 901], [758, 907], [780, 911], [802, 912], [824, 912], [846, 909],
      [867, 904], [888, 896], [905, 883], [919, 867], [927, 846], [930, 824], [934, 803], [935, 781], [936, 759], [936, 737],
      [936, 715], [936, 693], [936, 671], [936, 649], [936, 627], [936, 605], [936, 583],
    ],
  },
  {
    // Circuito gris con eses y un salto por encima del tramo de abajo (imagen 2).
    id: 'cruce',
    name: 'El Cruce',
    theme: 'circuit',
    laps: 4,
    scale: ROAD_WIDTH / 28,
    width: ROAD_WIDTH,
    frame: [360, 360],
    frameInset: 4,
    infields: [
      [[258, 0], [360, 0], [360, 68], [258, 68]],
      [[245, 273], [360, 273], [360, 360], [245, 360]],
      [[53, 122], [270, 122], [270, 218], [245, 218], [245, 133], [53, 133]],
      [[160, 180], [186, 180], [186, 218], [160, 218]],
      [[0, 208], [196, 208], [196, 220], [0, 220]],
      [[88, 272], [186, 272], [186, 286], [96, 286], [80, 296], [64, 300], [66, 292], [78, 282]],
    ],
    // Paredes a los lados del tramo de abajo del cruce (el de arriba pasa por encima).
    walls: [
      [[199, 220], [199, 273]],
      [[233, 220], [233, 273]],
    ],
    points: [
      [322.9, 144], [322.3, 136], [320.8, 128.2], [318.3, 120.6], [314.2, 113.8], [308.4, 108.4], [301.4, 104.6], [293.7, 102.3], [285.8, 101.2], [277.8, 100.8],
      [269.8, 100.7], [261.8, 100.9], [253.8, 101.3], [245.9, 101.5], [237.9, 100.9], [230, 99.5], [223, 95.9], [218, 89.8], [215.5, 82.2], [215.1, 74.2],
      [214.9, 66.3], [214.5, 58.3], [212.7, 50.5], [209.5, 43.2], [204.5, 37], [197.9, 32.6], [190.5, 29.4], [182.7, 27.7], [174.8, 27.1], [166.8, 27],
      [158.8, 27], [150.8, 27], [142.8, 27], [134.8, 27], [126.8, 27], [118.8, 27], [110.8, 27], [102.8, 27], [94.8, 27], [86.8, 27],
      [78.8, 27], [70.8, 27.2], [62.8, 27.7], [55, 29.4], [47.6, 32.3], [40.9, 36.7], [35.6, 42.6], [31.5, 49.5], [28.8, 57], [27.5, 64.9],
      [27.1, 72.8], [27, 80.8], [27, 88.8], [27, 96.8], [27, 104.8], [27, 112.8], [27, 120.8], [27, 128.8], [27, 136.8], [27, 144.8],
      [27, 152.8], [27.8, 160.8], [29.8, 168.5], [33.3, 175.6], [38.8, 181.4], [45.6, 185.6], [53.1, 188.2], [61.1, 189], [69.1, 189], [77, 188.5],
      [84.9, 187.3], [92.8, 185.9], [100.6, 184], [108.2, 181.7], [115.7, 178.9], [122.9, 175.4], [130.1, 171.8], [137.2, 168.2], [144.3, 164.5], [151.5, 161],
      [158.8, 157.9], [166.5, 155.7], [174.3, 154], [182.3, 153.6], [190.2, 154.4], [198, 156.4], [205, 160.1], [210.4, 165.9], [213.6, 173.2], [215.2, 181],
      [215.8, 189], [215.9, 197], [216, 205], [216.1, 213], [216.1, 221], [216.3, 229], [216.5, 237], [216.6, 245], [216.5, 253], [216.1, 261],
      [215.9, 268.9], [215.9, 276.9], [215.8, 284.9], [214.6, 292.8], [211.5, 300.2], [206.7, 306.5], [200.1, 310.9], [192.5, 313.4], [184.6, 314.6], [176.6, 314.8],
      [168.6, 314.7], [160.6, 314.5], [152.6, 314.2], [144.6, 314.1], [136.6, 314.1], [128.6, 314.1], [120.7, 314.4], [112.7, 315.4], [104.9, 317.1], [97.2, 319.1],
      [89.4, 320.9], [81.5, 322.2], [73.5, 322.9], [65.5, 323], [57.6, 321.9], [50.3, 318.8], [44.5, 313.4], [41.3, 306.1], [40.2, 298.3], [41.1, 290.3],
      [44, 282.9], [48.4, 276.3], [53.8, 270.3], [59.4, 264.7], [65.3, 259.3], [71.6, 254.4], [78.8, 251], [86.5, 248.8], [94.5, 247.8], [102.4, 247.4],
      [110.4, 247.2], [118.4, 247.1], [126.4, 247], [134.4, 247], [142.4, 247], [150.4, 247], [158.4, 247.1], [166.4, 247.1], [174.4, 247.2], [182.4, 247.2],
      [190.4, 246.5], [198.3, 245.7], [206.3, 245.3], [214.3, 245.1], [222.3, 245], [230.3, 245.2], [238.3, 245.6], [246.3, 246.3], [254.3, 246.8], [262.3, 246.9],
      [270.3, 246.9], [278.2, 246.8], [286.2, 246.3], [294.1, 244.9], [301.8, 242.8], [309, 239.4], [315, 234.1], [319.4, 227.5], [321.8, 219.9], [322.6, 211.9],
      [322.9, 203.9], [323, 195.9], [323, 187.9], [323, 179.9], [323, 172], [323, 164], [323, 156],
    ],
  },
  {
    // Curvas enlazadas en el bosque (imagen 3): horquillas y eses, con muros alrededor y entre los tramos.
    id: 'bosque',
    name: 'Bosque',
    theme: 'forest',
    laps: 2,
    scale: ROAD_WIDTH / 18,
    width: ROAD_WIDTH,
    fence: 0.85,
    points: [
      [107.2, 251.4], [107.4, 246.4], [107.7, 241.4], [108.4, 236.5], [109.4, 231.6], [110.9, 226.8], [112.8, 222.2], [115.3, 217.9], [118.2, 213.8], [121.4, 209.9],
      [124.9, 206.4], [128.6, 203.1], [132.7, 200.1], [137, 197.6], [141.5, 195.4], [146.1, 193.5], [150.8, 191.8], [155.6, 190.3], [160.4, 189], [165.2, 187.8],
      [170.1, 186.4], [174.8, 184.9], [179.4, 183], [183.9, 180.8], [188.2, 178.3], [192.3, 175.4], [196.1, 172.2], [199.7, 168.7], [203.1, 165], [206, 161],
      [208.7, 156.7], [210.7, 152.2], [212.2, 147.4], [213.3, 142.5], [213.9, 137.6], [214.2, 132.6], [214.4, 127.6], [214.3, 122.6], [214.2, 117.6], [214.2, 112.6],
      [214.2, 107.6], [214.3, 102.6], [214.5, 97.6], [214.8, 92.6], [215.4, 87.6], [216.4, 82.7], [217.9, 78], [220.1, 73.5], [222.9, 69.3], [226.5, 65.9],
      [230.8, 63.4], [235.5, 61.8], [240.4, 61.2], [245.4, 61.6], [250.2, 62.9], [254.6, 65.3], [258.4, 68.5], [261.6, 72.3], [264, 76.6], [265.8, 81.3],
      [266.9, 86.2], [267.3, 91.2], [267.3, 96.2], [267, 101.1], [266.7, 106.1], [266.3, 111.1], [265.9, 116.1], [265.5, 121.1], [265.1, 126.1], [264.6, 131],
      [264, 136], [263.1, 140.9], [262, 145.8], [260.6, 150.6], [258.9, 155.3], [256.9, 159.9], [254.6, 164.3], [252.2, 168.7], [249.7, 173], [247.2, 177.3],
      [244.7, 181.7], [242.5, 186.2], [240.7, 190.8], [239.4, 195.6], [238.7, 200.6], [238.8, 205.6], [239.8, 210.5], [241.9, 215], [244.7, 219], [248.4, 222.3],
      [252.9, 224.4], [257.9, 225], [262.8, 224.3], [267.4, 222.6], [271.6, 219.9], [275.3, 216.5], [278.6, 212.8], [281.8, 208.9], [284.8, 204.9], [287.6, 200.8],
      [290.5, 196.7], [293.6, 192.7], [296.8, 188.9], [300.1, 185.2], [303.5, 181.5], [306.9, 177.9], [310.4, 174.3], [313.9, 170.7], [317.5, 167.2], [321.3, 164],
      [325.5, 161.3], [330.1, 159.5], [335, 158.5], [340, 158.4], [344.9, 159.1], [349.6, 160.8], [353.9, 163.4], [357.9, 166.4], [361.5, 169.8], [365, 173.4],
      [368.6, 176.9], [372.2, 180.3], [376.1, 183.5], [380.2, 186.4], [384.6, 188.8], [389.1, 190.8], [393.8, 192.5], [398.6, 194], [403.3, 195.6], [408, 197.3],
      [412.6, 199.4], [416.9, 201.9], [420.7, 205.1], [423.8, 209], [425.7, 213.6], [426.6, 218.5], [426.7, 223.5], [426, 228.4], [424.6, 233.2], [422.4, 237.7],
      [419.1, 241.4], [415.1, 244.3], [410.5, 246.3], [405.7, 247.5], [400.7, 247.9], [395.7, 247.8], [390.7, 247.6], [385.7, 247.3], [380.7, 246.9], [375.7, 246.6],
      [370.8, 246.4], [365.8, 246.2], [360.8, 246.2], [355.8, 246.2], [350.8, 246.2], [345.8, 246.1], [340.8, 246.1], [335.8, 246.1], [330.8, 246.4], [325.8, 247.2],
      [321, 248.5], [316.6, 250.7], [312.8, 253.9], [310.2, 258.1], [309.3, 263], [309.6, 268], [310.8, 272.8], [312.8, 277.4], [315.5, 281.6], [318.8, 285.4],
      [322.3, 288.9], [325.8, 292.4], [329.4, 295.9], [333, 299.5], [336.5, 303], [340, 306.5], [343.6, 310.1], [347.1, 313.6], [350.6, 317.2], [354.1, 320.7],
      [357.6, 324.2], [361.2, 327.8], [364.7, 331.4], [368.2, 334.9], [371.7, 338.5], [375.3, 342], [378.9, 345.5], [382.3, 349], [385.9, 352.6], [389.4, 356.2],
      [392.8, 359.8], [396.3, 363.3], [399.9, 366.9], [403.5, 370.3], [407, 373.8], [410.5, 377.4], [414, 381], [417.4, 384.7], [420.6, 388.6], [423.5, 392.6],
      [425.9, 397], [427.8, 401.6], [428.9, 406.5], [429.1, 411.4], [428.4, 416.3], [426.5, 421], [423.1, 424.6], [419, 427.5], [414.5, 429.6], [409.7, 431],
      [404.8, 431.7], [399.8, 431.7], [394.9, 430.8], [390.2, 429.2], [385.8, 426.8], [381.8, 423.8], [378.1, 420.4], [374.7, 416.7], [371.7, 412.7], [368.8, 408.7],
      [365.8, 404.7], [362.6, 400.9], [359.1, 397.3], [355.1, 394.2], [350.7, 392], [346, 390.2], [341.2, 388.8], [336.5, 387.1], [332, 384.9], [328, 381.9],
      [324.9, 378], [322.4, 373.7], [320.4, 369.2], [318.3, 364.6], [316.2, 360.1], [313.7, 355.7], [310.7, 351.7], [307.3, 348.1], [303.5, 344.9], [299.3, 342.2],
      [294.8, 339.9], [290.2, 338], [285.4, 336.6], [280.5, 335.5], [275.6, 334.6], [270.7, 333.9], [265.7, 333.3], [260.8, 332.6], [255.8, 331.9], [250.9, 330.8],
      [246.2, 329.3], [241.6, 327.2], [237.5, 324.5], [233.9, 321], [230.9, 317], [228.2, 312.8], [225.7, 308.4], [223.4, 304], [221.1, 299.6], [218.8, 295.2],
      [216.4, 290.8], [214, 286.4], [211.4, 282.1], [208.6, 278], [205.5, 274.1], [201.9, 270.6], [197.8, 267.8], [193.1, 266.1], [188.2, 265.7], [183.3, 266.4],
      [178.7, 268.4], [174.9, 271.6], [172.2, 275.8], [170.3, 280.4], [169.2, 285.3], [168.6, 290.2], [168.4, 295.2], [168.5, 300.2], [168.8, 305.2], [168.9, 310.2],
      [169, 315.2], [169, 320.2], [169.1, 325.2], [169.1, 330.2], [169.1, 335.2], [169.1, 340.2], [169.1, 345.2], [169.1, 350.2], [169.1, 355.2], [169.1, 360.2],
      [169.1, 365.2], [169.1, 370.2], [168.9, 375.2], [168.3, 380.2], [167.3, 385.1], [165.8, 389.8], [163.4, 394.2], [160.5, 398.2], [156.8, 401.6], [152.6, 404.2],
      [148, 406.1], [143.1, 407], [138.1, 407.4], [133.1, 407], [128.3, 405.8], [123.8, 403.7], [119.8, 400.7], [116.4, 397.1], [113.7, 392.9], [111.6, 388.3],
      [110, 383.6], [108.8, 378.8], [108.1, 373.8], [107.7, 368.8], [107.5, 363.8], [107.4, 358.8], [107.3, 353.8], [107.3, 348.8], [107.3, 343.8], [107.3, 338.8],
      [107.4, 333.8], [107.5, 328.8], [107.6, 323.8], [107.6, 318.8], [107.7, 313.8], [107.8, 308.8], [107.9, 303.8], [107.9, 298.8], [107.9, 293.8], [107.9, 288.8],
      [107.9, 283.8], [107.9, 278.8], [107.8, 273.8], [107.7, 268.8], [107.5, 263.8], [107.3, 258.9],
    ],
  },
  {
    // Camino de tierra entre lagos (imagen 4): puente de madera sobre el agua y un salto por encima de otro tramo.
    id: 'lagos',
    name: 'Los Lagos',
    theme: 'lakes',
    laps: 2,
    scale: ROAD_WIDTH / 20,
    width: ROAD_WIDTH,
    fence: 0.85,
    water: [
      [[238, 45], [262, 22], [290, 15], [320, 22], [345, 25], [372, 30], [392, 45], [398, 75], [402, 110], [412, 145], [414, 170], [402, 190], [388, 195], [372, 185], [352, 172], [325, 166], [300, 172], [278, 182], [262, 200], [252, 210], [240, 210], [222, 203], [216, 185], [216, 150], [220, 110], [226, 75]],
      [[222, 206], [260, 206], [260, 240], [222, 240]],
      [[120, 120], [134, 120], [150, 142], [163, 162], [166, 180], [166, 205], [170, 226], [180, 237], [205, 238], [230, 237], [258, 238], [290, 238], [312, 245], [322, 256], [318, 270], [300, 290], [275, 300], [240, 306], [205, 308], [183, 313], [176, 333], [150, 338], [124, 338], [118, 330], [118, 292], [112, 276], [100, 264], [93, 250], [92, 200], [96, 172], [108, 142]],
      [[10, 256], [26, 249], [42, 256], [47, 280], [51, 305], [64, 324], [78, 338], [80, 354], [64, 361], [36, 361], [13, 350], [7, 320], [7, 282]],
      [[355, 332], [352, 314], [360, 300], [372, 288], [386, 272], [400, 259], [416, 252], [416, 336], [396, 342], [366, 342]],
    ],
    points: [
      [72, 188.6], [72, 182.9], [72, 177.2], [72, 171.5], [72, 165.7], [72, 160], [72, 154.3], [72, 148.6], [72, 142.9], [72, 137.2],
      [72, 131.5], [72, 125.7], [72, 120], [72, 114.3], [72, 108.6], [72, 102.9], [72, 97.2], [72, 91.5], [72, 85.7], [72, 80],
      [72, 74.3], [72, 68.6], [72, 62.9], [72.1, 57.2], [72.4, 51.5], [73.5, 45.9], [75.7, 40.6], [78.9, 36], [83, 32], [87.7, 28.8],
      [92.9, 26.4], [98.3, 24.4], [103.6, 22.4], [108.9, 20.3], [114.4, 18.6], [120, 17.6], [125.7, 17.5], [131.3, 18.5], [136.4, 21], [140.7, 24.6],
      [143.7, 29.5], [145.2, 35], [145.8, 40.7], [146, 46.4], [146, 52.1], [146, 57.8], [146, 63.5], [146.1, 69.2], [146.1, 74.9], [146.4, 80.6],
      [147.4, 86.3], [149.6, 91.5], [153.5, 95.5], [158.6, 97.8], [164.2, 98.7], [169.9, 98.9], [175.6, 99], [181.4, 99.1], [187, 99.6], [192.6, 100.7],
      [197.8, 103.1], [202.2, 106.6], [205.6, 111.2], [207.4, 116.6], [207.8, 122.3], [206.8, 128], [204.7, 133.3], [201.6, 138], [197.7, 142.2], [193.8, 146.4],
      [190.4, 151], [187.9, 156.1], [186.2, 161.5], [185.2, 167.1], [184.7, 172.8], [184.5, 178.5], [184.4, 184.2], [184.3, 190], [184.2, 195.7], [184.3, 201.4],
      [184.6, 207.1], [185.6, 212.7], [187.8, 217.9], [191.7, 222], [197, 224.2], [202.6, 224.8], [208.4, 224.9], [214.1, 224.9], [219.8, 224.8], [225.4, 224],
      [231, 222.8], [236.6, 221.7], [242.3, 221.5], [248, 222.2], [253.5, 223.4], [259.2, 224.4], [264.9, 224.8], [270.6, 224.6], [276.2, 223.8], [281.7, 222.2],
      [286.8, 219.7], [291.5, 216.5], [296, 213], [300.3, 209.3], [304.6, 205.5], [309.2, 202], [314.1, 199.1], [319.3, 196.8], [324.8, 195.1], [330.4, 194.3],
      [336.1, 194.2], [341.8, 195], [347.2, 196.8], [351.9, 200], [355.4, 204.4], [357.4, 209.7], [359, 215.2], [361.8, 220], [366.2, 223.3], [371.6, 225.2],
      [377.1, 226.7], [382.1, 229.3], [385.1, 233.8], [385.4, 239.4], [383.5, 244.8], [380.5, 249.6], [376.7, 253.9], [372.8, 258], [368.8, 262.2], [364.8, 266.3],
      [360.9, 270.3], [356.9, 274.5], [352.8, 278.5], [348.7, 282.5], [344.7, 286.5], [340.6, 290.5], [336.6, 294.5], [332.5, 298.6], [328.5, 302.6], [324.5, 306.7],
      [320.4, 310.7], [316.1, 314.5], [311.6, 317.9], [306.6, 320.7], [301.4, 323.1], [296.1, 325.1], [290.7, 327.1], [285.2, 328.6], [279.6, 329.5], [273.9, 329.9],
      [268.1, 330], [262.4, 330], [256.7, 330.1], [251, 330.1], [245.3, 330.1], [239.6, 330.2], [233.9, 330.2], [228.2, 330.3], [222.4, 330.4], [216.7, 330.7],
      [211.1, 331.4], [205.8, 333.4], [201.6, 337], [198.5, 341.8], [196.2, 347], [194.4, 352.5], [193.1, 358], [192.2, 363.7], [191.6, 369.4], [191.3, 375.1],
      [191, 380.8], [190.7, 386.5], [190.5, 392.2], [190.4, 397.9], [190.5, 403.6], [190.7, 409.3], [190.8, 415], [190.9, 420.8], [191.4, 426.4], [192.8, 432],
      [195.6, 436.9], [199.8, 440.6], [204.9, 443.1], [210.5, 444.2], [216.1, 443.8], [221.5, 442], [226.3, 439], [230.6, 435.3], [234.6, 431.2], [238.5, 427],
      [242.3, 422.7], [246, 418.4], [249.9, 414.3], [254, 410.3], [258.2, 406.3], [262.3, 402.4], [266.9, 399], [272, 396.5], [277.6, 395.2], [283.3, 394.6],
      [289, 394.3], [294.7, 394.2], [300.4, 394.4], [306.1, 394.7], [311.8, 394.7], [317.5, 394.3], [323.1, 393.3], [328.5, 391.4], [333.3, 388.5], [336.9, 384.1],
      [338.5, 378.7], [338.4, 373.1], [336.2, 367.8], [332.3, 363.7], [327.1, 361.5], [321.4, 360.8], [315.7, 360.8], [310, 360.7], [304.3, 360.4], [298.6, 359.8],
      [292.9, 359.5], [287.2, 359.5], [281.5, 359.9], [275.8, 360.4], [270.1, 360.8], [264.4, 361], [258.7, 361], [253, 361.1], [247.3, 361.5], [241.6, 361.9],
      [235.9, 361.8], [230.3, 360.7], [224.8, 359.1], [219.2, 357.8], [213.6, 357.1], [207.9, 356.9], [202.2, 357.4], [196.5, 358.2], [190.9, 359.2], [185.3, 360.4],
      [179.8, 361.9], [174.3, 363.4], [168.7, 364.7], [163.1, 366], [157.7, 367.7], [152.8, 370.5], [148.4, 374.2], [144.7, 378.5], [141.5, 383.2], [138.6, 388.2],
      [136.2, 393.3], [134.2, 398.7], [133, 404.3], [132.1, 409.9], [131.1, 415.5], [129.7, 421.1], [127.7, 426.4], [125, 431.4], [121.2, 435.7], [116.5, 439],
      [111.3, 441.4], [106, 443.4], [100.5, 445], [94.9, 446], [89.2, 446.6], [83.5, 446.9], [77.8, 446.9], [72.1, 446.9], [66.4, 446.7], [60.7, 446.1],
      [55.2, 444.7], [49.9, 442.5], [44.8, 439.9], [40, 436.8], [35.6, 433.2], [31.6, 429.2], [27.9, 424.8], [24.8, 420], [23, 414.6], [22.4, 408.9],
      [23.4, 403.3], [26.2, 398.3], [30.6, 394.6], [35.7, 392.2], [41.2, 390.8], [46.9, 390.2], [52.6, 390], [58.3, 390], [64, 390], [69.8, 390],
      [75.5, 390], [81.2, 389.9], [86.9, 389.6], [92.5, 388.8], [97.9, 387], [102.6, 383.9], [105.9, 379.3], [107.6, 373.9], [108.3, 368.2], [108.6, 362.5],
      [108.7, 356.8], [108.8, 351.1], [108.7, 345.4], [108.6, 339.7], [108.3, 334], [107.6, 328.3], [105.6, 323], [102.2, 318.5], [97.7, 314.9], [92.8, 312],
      [87.8, 309.3], [82.9, 306.3], [78.6, 302.6], [75.2, 298.1], [72.9, 292.9], [71.7, 287.4], [71.2, 281.7], [71.3, 276], [71.5, 270.2], [71.7, 264.5],
      [71.9, 258.8], [72, 253.1], [72, 247.4], [72, 241.7], [72, 236], [72, 230.3], [72, 224.5], [72, 218.8], [72, 213.1], [72, 207.4],
      [72, 201.7], [72, 196],
    ],
  },
  {
    // El dibujo de los bordes (imagen 5): recta de meta, rizo arriba a la izquierda (se pasa por encima de la entrada),
    // recta de arriba y bajada en zigzag por la derecha.
    id: 'rizo',
    name: 'El Rizo',
    theme: 'sketch',
    laps: 5,
    scale: ROAD_WIDTH / 16,
    width: ROAD_WIDTH,
    smoothing: [4, 3],
    fence: 0.55,
    points: [
      [64.5, 121], [64.5, 104], [62, 92], [54, 84], [45, 78], [42, 66], [42, 52], [41, 40], [38, 28], [32, 16],
      [22, 8], [11, 8], [4, 16], [4, 28], [11, 36], [22, 38], [34, 36], [46, 34], [58, 34], [68, 30],
      [74, 22], [77, 14], [84, 9], [100, 9], [122, 9], [130, 14], [131, 28], [131, 45], [133, 60], [142, 72],
      [158, 82], [170, 92], [173, 105], [166, 122], [149, 136], [134, 150], [120, 164], [107, 177], [94, 187], [80, 190],
      [70, 183], [65, 170], [64.5, 155], [64.5, 138],
    ],
  },
];

/** Curva cerrada Catmull-Rom centripeta (sin bucles raros entre puntos desiguales). */
function catmullRom(points: Point[], perSegment: number): Point[] {
  const out: Point[] = [];
  const n = points.length;

  for (let index = 0; index < n; index += 1) {
    const p0 = points[(index - 1 + n) % n];
    const p1 = points[index];
    const p2 = points[(index + 1) % n];
    const p3 = points[(index + 2) % n];
    const knot = (a: Point, b: Point) => Math.max(1e-4, Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])));
    const t0 = 0;
    const t1 = t0 + knot(p0, p1);
    const t2 = t1 + knot(p1, p2);
    const t3 = t2 + knot(p2, p3);

    for (let step = 0; step < perSegment; step += 1) {
      const t = t1 + ((t2 - t1) * step) / perSegment;
      const mix = (a: Point, b: Point, ta: number, tb: number): Point => [
        ((tb - t) / (tb - ta)) * a[0] + ((t - ta) / (tb - ta)) * b[0],
        ((tb - t) / (tb - ta)) * a[1] + ((t - ta) / (tb - ta)) * b[1],
      ];
      const a1 = mix(p0, p1, t0, t1);
      const a2 = mix(p1, p2, t1, t2);
      const a3 = mix(p2, p3, t2, t3);
      const b1 = mix(a1, a2, t0, t2);
      const b2 = mix(a2, a3, t1, t3);
      out.push(mix(b1, b2, t1, t2));
    }
  }

  return out;
}

/** Puntos repartidos a distancia fija a lo largo de la curva cerrada. */
function resample(points: Point[], step: number): Point[] {
  const out: Point[] = [points[0]];
  let carry = 0;

  for (let index = 0; index < points.length; index += 1) {
    const [ax, ay] = points[index];
    const [bx, by] = points[(index + 1) % points.length];
    const segment = Math.hypot(bx - ax, by - ay);
    let along = step - carry;

    while (along <= segment) {
      const t = along / segment;
      out.push([ax + (bx - ax) * t, ay + (by - ay) * t]);
      along += step;
    }

    carry = segment - (along - step);
  }

  // El ultimo no debe pisar al primero.
  const last = out[out.length - 1];

  if (Math.hypot(last[0] - out[0][0], last[1] - out[0][1]) < step * 0.5) {
    out.pop();
  }

  return out;
}

/** Media movil circular (varias pasadas): curvatura suave, sin esquinas entre rectas y curvas. */
function smooth(points: Point[], radius: number, passes: number): Point[] {
  let current = points;
  const n = points.length;

  for (let pass = 0; pass < passes; pass += 1) {
    const next: Point[] = [];

    for (let index = 0; index < n; index += 1) {
      let sx = 0;
      let sy = 0;

      for (let offset = -radius; offset <= radius; offset += 1) {
        const [x, y] = current[(index + offset + n) % n];
        sx += x;
        sy += y;
      }

      next.push([sx / (radius * 2 + 1), sy / (radius * 2 + 1)]);
    }

    current = next;
  }

  return current;
}

function intersect(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): Point | null {
  const cross = (ox: number, oy: number, px: number, py: number, qx: number, qy: number) => (px - ox) * (qy - oy) - (py - oy) * (qx - ox);
  const d1 = cross(cx, cy, dx, dy, ax, ay);
  const d2 = cross(cx, cy, dx, dy, bx, by);
  const d3 = cross(ax, ay, bx, by, cx, cy);
  const d4 = cross(ax, ay, bx, by, dx, dy);

  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    const t = d3 / (d3 - d4);
    return [cx + (dx - cx) * t, cy + (dy - cy) * t];
  }

  return null;
}

/** Punto dentro de un poligono (regla par-impar). */
export function insidePolygon(polygon: Point[], x: number, y: number): boolean {
  let inside = false;

  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];

    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }

  return inside;
}

/**
 * Muros que rodean la pista: el borde de la zona a `reach` del centro de la carretera y, entre dos tramos que pasan
 * cerca (lejos en el recorrido), una pared por la mitad para que no se pueda atajar. Cerca de los cruces no hay
 * paredes entre tramos. Sale de una rejilla (marching squares), asi que los muros son lineas continuas.
 */
function buildFence(xs: Float64Array, ys: Float64Array, distances: Float64Array, length: number, width: number, reach: number, bridges: Bridge[]): Point[][] {
  const n = xs.length;
  const cell = 20;
  const gap = 18;
  const apart = width * 3;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (let index = 0; index < n; index += 1) {
    minX = Math.min(minX, xs[index]);
    minY = Math.min(minY, ys[index]);
    maxX = Math.max(maxX, xs[index]);
    maxY = Math.max(maxY, ys[index]);
  }

  const x0 = minX - reach - cell * 3;
  const y0 = minY - reach - cell * 3;
  const cols = Math.ceil((maxX + reach + cell * 3 - x0) / cell);
  const rows = Math.ceil((maxY + reach + cell * 3 - y0) / cell);
  const nodes = (cols + 1) * (rows + 1);
  const near = new Float64Array(nodes).fill(Infinity);
  const nearIndex = new Int32Array(nodes).fill(-1);
  const other = new Float64Array(nodes).fill(Infinity);
  const radius = Math.ceil((reach + gap) / cell) + 1;
  const stamp = (visit: (node: number, distance: number, index: number) => void) => {
    for (let index = 0; index < n; index += 1) {
      const cx = Math.round((xs[index] - x0) / cell);
      const cy = Math.round((ys[index] - y0) / cell);

      for (let gy = Math.max(0, cy - radius); gy <= Math.min(rows, cy + radius); gy += 1) {
        for (let gx = Math.max(0, cx - radius); gx <= Math.min(cols, cx + radius); gx += 1) {
          visit(gy * (cols + 1) + gx, Math.hypot(x0 + gx * cell - xs[index], y0 + gy * cell - ys[index]), index);
        }
      }
    }
  };

  // Tramo mas cercano a cada nodo y, despues, el mas cercano de los que estan lejos en el recorrido.
  stamp((node, distance, index) => {
    if (distance < near[node]) {
      near[node] = distance;
      nearIndex[node] = index;
    }
  });
  stamp((node, distance, index) => {
    const mine = nearIndex[node];

    if (mine < 0 || distance >= other[node]) {
      return;
    }

    const along = Math.abs(distances[index] - distances[mine]);

    if (Math.min(along, length - along) > apart) {
      other[node] = distance;
    }
  });

  const field = new Float64Array(nodes);

  for (let gy = 0; gy <= rows; gy += 1) {
    for (let gx = 0; gx <= cols; gx += 1) {
      const node = gy * (cols + 1) + gx;
      const x = x0 + gx * cell;
      const y = y0 + gy * cell;
      const crossing = bridges.some((bridge) => Math.hypot(x - bridge.at[0], y - bridge.at[1]) < width * 2.2);
      field[node] = Math.min(reach - near[node], crossing ? Infinity : other[node] - near[node] - gap);
    }
  }

  // Marching squares: cada arista de la rejilla tiene su punto de corte (el mismo para las dos casillas vecinas).
  const edgePoint = new Map<number, Point>();
  const pointOn = (a: number, b: number, edge: number): number => {
    if (!edgePoint.has(edge)) {
      const ax = a % (cols + 1);
      const ay = Math.floor(a / (cols + 1));
      const bx = b % (cols + 1);
      const by = Math.floor(b / (cols + 1));
      const t = field[a] / (field[a] - field[b]);
      edgePoint.set(edge, [x0 + (ax + (bx - ax) * t) * cell, y0 + (ay + (by - ay) * t) * cell]);
    }

    return edge;
  };
  const links = new Map<number, number[]>();
  const link = (a: number, b: number) => {
    links.set(a, [...(links.get(a) || []), b]);
    links.set(b, [...(links.get(b) || []), a]);
  };

  for (let gy = 0; gy < rows; gy += 1) {
    for (let gx = 0; gx < cols; gx += 1) {
      const tl = gy * (cols + 1) + gx;
      const tr = tl + 1;
      const bl = tl + cols + 1;
      const br = bl + 1;
      const code = (field[tl] > 0 ? 8 : 0) | (field[tr] > 0 ? 4 : 0) | (field[br] > 0 ? 2 : 0) | (field[bl] > 0 ? 1 : 0);

      if (code === 0 || code === 15) {
        continue;
      }

      const top = () => pointOn(tl, tr, tl * 2);
      const bottom = () => pointOn(bl, br, bl * 2);
      const left = () => pointOn(tl, bl, tl * 2 + 1);
      const right = () => pointOn(tr, br, tr * 2 + 1);
      const center = (field[tl] + field[tr] + field[br] + field[bl]) / 4 > 0;
      const pairs: Record<number, Array<[() => number, () => number]>> = {
        1: [[left, bottom]],
        2: [[bottom, right]],
        3: [[left, right]],
        4: [[top, right]],
        5: center ? [[left, top], [bottom, right]] : [[left, bottom], [top, right]],
        6: [[top, bottom]],
        7: [[left, top]],
        8: [[left, top]],
        9: [[top, bottom]],
        10: center ? [[top, right], [left, bottom]] : [[left, top], [bottom, right]],
        11: [[top, right]],
        12: [[left, right]],
        13: [[bottom, right]],
        14: [[left, bottom]],
      };

      for (const [a, b] of pairs[code]) {
        link(a(), b());
      }
    }
  }

  // Se encadenan los trozos en lineas (cerradas casi siempre).
  const used = new Set<number>();
  const lines: Point[][] = [];

  for (const start of links.keys()) {
    if (used.has(start)) {
      continue;
    }

    // Si la linea esta abierta, se empieza por un extremo.
    let first = start;
    const seen = new Set<number>([start]);
    let walker = start;
    let previous = -1;

    while (true) {
      const next = (links.get(walker) || []).find((item) => item !== previous && !seen.has(item));

      if (next === undefined) {
        break;
      }

      seen.add(next);
      previous = walker;
      walker = next;
    }

    if ((links.get(walker) || []).length < 2) {
      first = walker;
    }

    const line: Point[] = [];
    let current = first;
    previous = -1;

    while (current !== undefined && !used.has(current)) {
      used.add(current);
      line.push(edgePoint.get(current)!);
      const options: number[] = links.get(current) || [];
      const next = options.find((item) => item !== previous && !used.has(item));
      previous = current;
      current = next as number;
    }

    // Cerrada: vuelve al principio.
    if ((links.get(first) || []).includes(previous) && line.length > 2) {
      line.push(line[0]);
    }

    if (line.length > 1) {
      lines.push(line);
    }
  }

  return lines;
}

const cache = new Map<string, Track>();

export function buildTrack(definition: TrackDefinition): Track {
  const cached = cache.get(definition.id);

  if (cached) {
    return cached;
  }

  const scale = definition.scale;
  const toWorld = (polygon: Point[]): Point[] => polygon.map(([x, y]) => [x * scale, y * scale]);
  const [smoothRadius, smoothPasses] = definition.smoothing || [2, 2];
  const points = resample(smooth(resample(catmullRom(toWorld(definition.points), 8), STEP), smoothRadius, smoothPasses), STEP);
  const n = points.length;
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  const distances = new Float64Array(n);
  const angles = new Float64Array(n);
  let total = 0;

  for (let index = 0; index < n; index += 1) {
    xs[index] = points[index][0];
    ys[index] = points[index][1];

    if (index > 0) {
      total += Math.hypot(xs[index] - xs[index - 1], ys[index] - ys[index - 1]);
    }

    distances[index] = total;
  }

  const length = total + Math.hypot(xs[0] - xs[n - 1], ys[0] - ys[n - 1]);

  for (let index = 0; index < n; index += 1) {
    const next = (index + 1) % n;
    const previous = (index - 1 + n) % n;
    angles[index] = Math.atan2(ys[next] - ys[previous], xs[next] - xs[previous]);
  }

  // Cruces: la pasada posterior (en el orden de la carrera) va por el puente.
  const upper = new Uint8Array(n);
  const bridges: Bridge[] = [];
  const gap = Math.ceil((definition.width * 2) / STEP);
  const span = Math.ceil((definition.width * 0.75 + 120) / STEP);

  for (let i = 0; i < n; i += 1) {
    const ni = (i + 1) % n;

    for (let j = i + gap; j < n; j += 1) {
      if (n - (j - i) < gap) {
        continue;
      }

      const nj = (j + 1) % n;
      const hit = intersect(xs[i], ys[i], xs[ni], ys[ni], xs[j], ys[j], xs[nj], ys[nj]);

      if (hit && !bridges.some((bridge) => Math.hypot(bridge.at[0] - hit[0], bridge.at[1] - hit[1]) < definition.width)) {
        bridges.push({ from: (j - span + n) % n, to: (j + span) % n, lowerFrom: (i - span + n) % n, lowerTo: (i + span) % n, at: hit });

        for (let k = -span; k <= span; k += 1) {
          upper[(j + k + n) % n] = 1;
        }
      }
    }
  }

  // Lagos y puente de madera (los tramos de carretera que pasan por encima del agua tienen barandillas).
  const water = (definition.water || []).map(toWorld);
  const overWater = new Uint8Array(n);
  const railed = new Uint8Array(n);

  for (let index = 0; index < n; index += 1) {
    overWater[index] = water.some((polygon) => insidePolygon(polygon, xs[index], ys[index])) ? 1 : 0;
    railed[index] = upper[index] || overWater[index];
  }

  // Muros: marco de la imagen, zonas cerradas, lineas sueltas y los que rodean la pista.
  const frame = definition.frame
    ? {
        minX: (definition.frameInset || 0) * scale,
        minY: (definition.frameInset || 0) * scale,
        maxX: (definition.frame[0] - (definition.frameInset || 0)) * scale,
        maxY: (definition.frame[1] - (definition.frameInset || 0)) * scale,
      }
    : null;
  const infields = (definition.infields || []).map(toWorld);
  const wallLines = (definition.walls || []).map(toWorld);
  const fenceLines = definition.fence ? buildFence(xs, ys, distances, length, definition.width, definition.width * (0.5 + definition.fence), bridges) : [];
  const segments: number[] = [];
  const addLine = (line: Point[], closed: boolean) => {
    for (let index = 0; index < line.length - (closed ? 0 : 1); index += 1) {
      const [ax, ay] = line[index];
      const [bx, by] = line[(index + 1) % line.length];

      if (ax !== bx || ay !== by) {
        segments.push(ax, ay, bx, by);
      }
    }
  };

  if (frame) {
    addLine(
      [
        [frame.minX, frame.minY],
        [frame.maxX, frame.minY],
        [frame.maxX, frame.maxY],
        [frame.minX, frame.maxY],
      ],
      true,
    );
  }

  infields.forEach((polygon) => addLine(polygon, true));
  wallLines.forEach((line) => addLine(line, false));
  fenceLines.forEach((line) => addLine(line, false));
  const walls = new Float64Array(segments);
  const wallCells = new Map<number, number[]>();

  for (let segment = 0; segment < walls.length / 4; segment += 1) {
    const [ax, ay, bx, by] = walls.subarray(segment * 4, segment * 4 + 4);

    for (let cx = Math.floor((Math.min(ax, bx) - 40) / WALL_CELL); cx <= Math.floor((Math.max(ax, bx) + 40) / WALL_CELL); cx += 1) {
      for (let cy = Math.floor((Math.min(ay, by) - 40) / WALL_CELL); cy <= Math.floor((Math.max(ay, by) + 40) / WALL_CELL); cy += 1) {
        const key = wallCellKey(cx, cy);
        wallCells.set(key, [...(wallCells.get(key) || []), segment]);
      }
    }
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const grow = (x: number, y: number) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };

  for (let index = 0; index < n; index += 1) {
    grow(xs[index] - definition.width, ys[index] - definition.width);
    grow(xs[index] + definition.width, ys[index] + definition.width);
  }

  fenceLines.flat().forEach(([x, y]) => grow(x, y));

  if (frame) {
    grow(0, 0);
    grow(definition.frame![0] * scale, definition.frame![1] * scale);
  }

  // Puntos de control repartidos por la vuelta (ni en la salida ni cerca de un cruce, para que no haya dudas de
  // si se ha pasado por el tramo de arriba o el de abajo).
  const nearCrossing = (index: number) =>
    bridges.some((bridge) => Math.hypot(xs[index] - bridge.at[0], ys[index] - bridge.at[1]) < definition.width * 2.2);
  const count = Math.max(8, Math.round(length / CHECKPOINT_SPACING));
  const checkpoints: number[] = [];

  for (let k = 1; k <= count; k += 1) {
    const target = (k / (count + 1)) * length;
    let index = 0;

    while (index < n - 1 && distances[index] < target) {
      index += 1;
    }

    // Si cae junto a un cruce, se mueve hacia delante hasta que queda despejado.
    let shifted = index;

    while (nearCrossing(shifted) && shifted < n - 1) {
      shifted += 1;
    }

    if (distances[shifted] < length - 400 && !checkpoints.includes(shifted) && (!checkpoints.length || shifted - checkpoints[checkpoints.length - 1] > 30)) {
      checkpoints.push(shifted);
    }
  }

  const track: Track = {
    definition,
    laps: definition.laps,
    xs,
    ys,
    distances,
    angles,
    upper,
    overWater,
    railed,
    length,
    width: definition.width,
    bridges,
    checkpoints,
    walls,
    wallCells,
    wallLines,
    fenceLines,
    infields,
    water,
    frame,
    bounds: { minX, minY, maxX, maxY },
  };
  cache.set(definition.id, track);
  return track;
}

export function wallCellKey(cx: number, cy: number): number {
  return (cx + 2048) * 4096 + (cy + 2048);
}

/**
 * Punto de la linea central mas cercano, buscando solo cerca del ultimo conocido (asi, en un cruce, el coche
 * sigue en su tramo y no "salta" al de abajo o al de arriba).
 */
export function trackIndexNear(track: Track, x: number, y: number, hint: number, back = 30, ahead = 60): number {
  const n = track.xs.length;
  let best = hint;
  let bestDistance = Infinity;

  for (let offset = -back; offset <= ahead; offset += 1) {
    const index = (hint + offset + n) % n;
    const distance = (track.xs[index] - x) ** 2 + (track.ys[index] - y) ** 2;

    if (distance < bestDistance) {
      bestDistance = distance;
      best = index;
    }
  }

  return best;
}

/** Punto de la linea central mas cercano en toda la vuelta (para quien se ha ido lejos por el campo). */
export function trackIndexAnywhere(track: Track, x: number, y: number): number {
  let best = 0;
  let bestDistance = Infinity;

  for (let index = 0; index < track.xs.length; index += 1) {
    const distance = (track.xs[index] - x) ** 2 + (track.ys[index] - y) ** 2;

    if (distance < bestDistance) {
      bestDistance = distance;
      best = index;
    }
  }

  return best;
}

/** Distancia del punto al centro de la carretera en el indice dado (cerca de el). */
export function distanceToCenter(track: Track, x: number, y: number, index: number): number {
  const n = track.xs.length;
  let best = Infinity;

  for (let offset = -2; offset <= 2; offset += 1) {
    const a = (index + offset + n) % n;
    const b = (a + 1) % n;
    const ax = track.xs[a];
    const ay = track.ys[a];
    const dx = track.xs[b] - ax;
    const dy = track.ys[b] - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(x - (ax + dx * t), y - (ay + dy * t)));
  }

  return best;
}

/** Posicion de salida: filas de dos detras de la linea, mirando hacia delante. */
export function gridSlot(track: Track, slot: number): { x: number; y: number; angle: number; index: number } {
  const n = track.xs.length;
  const row = Math.floor(slot / 2);
  const behind = 70 + row * 95;
  const index = (n - Math.round(behind / STEP) + n) % n;
  const angle = track.angles[index];
  const side = (slot % 2 ? 1 : -1) * track.width * 0.22;
  return { x: track.xs[index] - Math.sin(angle) * side, y: track.ys[index] + Math.cos(angle) * side, angle, index };
}

export const TRACK_STEP = STEP;
