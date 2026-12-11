// Curated model families checked against the NHTSA vPIC make/model catalog and manufacturers' model ranges.
// https://vpic.nhtsa.dot.gov/api/ · https://www.bmwusa.com/all-bmws/sedan.html · https://www.lada.ru/
// https://www.uaz.ru/cars · https://haval.ru/ · https://www.chery.ru/ · https://www.geely-motors.com/ · https://changanauto.ru/
const makeModels = [
  ['Audi', 'Ауди', 'A1|A2|A3|A4|A5|A6|A7|A8|Q2|Q3|Q4 e-tron|Q5|Q7|Q8|TT|R8|e-tron|e-tron GT'],
  ['BMW', 'БМВ', '1 Series|2 Series|3 Series|4 Series|5 Series|6 Series|7 Series|8 Series|X1|X2|X3|X4|X5|X6|X7|Z3|Z4|i3|i4|i5|i7|i8|iX|XM'],
  ['Mercedes-Benz', 'Мерседес Бенц', 'A-Class|B-Class|C-Class|E-Class|S-Class|G-Class|V-Class|CLA|CLS|GLA|GLB|GLC|GLE|GLK|GLS|GL|M-Class|SL|SLK|SLC|EQA|EQB|EQC|EQE|EQS|Sprinter|Vito'],
  ['Volkswagen', 'Фольксваген Фольц VW', 'Golf|Polo|Passat|Jetta|Bora|Tiguan|Touareg|Tayron|Taos|Teramont|T-Roc|T-Cross|Arteon|Scirocco|Touran|Caddy|Caravelle|Multivan|Transporter|Crafter|Amarok|Beetle|ID.3|ID.4|ID.6|ID.7'],
  ['Škoda', 'Шкода Skoda', 'Octavia|Fabia|Rapid|Superb|Kodiaq|Karoq|Kamiq|Scala|Yeti|Roomster|Citigo|Enyaq'],
  ['LADA', 'Лада ВАЗ VAZ', 'Granta|Vesta|Iskra|Aura|Largus|Niva Legend|Niva Travel|Kalina|Priora|XRAY|Samara|2104|2105|2106|2107|2108|2109|21099|2110|2111|2112|2113|2114|2115'],
  ['УАЗ', 'UAZ', 'Патриот|Пикап|Хантер|Буханка|Профи|469'],
  ['ГАЗ', 'GAZ', 'ГАЗель|ГАЗель Next|ГАЗель NN|Соболь|Соболь NN|Волга|Сайбер'],
  ['Москвич', 'Moskvich', '3|3е|6|8|2140|2141'],
  ['Toyota', 'Тойота Тоёта', 'Camry|Corolla|RAV4|Land Cruiser|Land Cruiser Prado|Highlander|Fortuner|Hilux|Yaris|Avensis|C-HR|Corolla Cross|Prius|Venza|Crown|Alphard|Sienna|Verso|Auris|Supra|Mark II|Chaser|Probox|Harrier|Tundra|Sequoia|Tacoma'],
  ['Lexus', 'Лексус', 'IS|ES|GS|LS|CT|UX|NX|RX|GX|LX|LM|RC|LC|RZ'],
  ['Nissan', 'Ниссан', 'Qashqai|X-Trail|Murano|Juke|Terrano|Pathfinder|Patrol|Almera|Teana|Tiida|Note|Micra|March|Sunny|Sentra|Maxima|Navara|NP300|Leaf|Ariya|Serena|Elgrand|Skyline|GT-R'],
  ['Infiniti', 'Инфинити', 'Q30|Q50|Q60|Q70|FX|EX|JX|G|M|QX30|QX50|QX55|QX56|QX60|QX70|QX80'],
  ['Honda', 'Хонда', 'Accord|Civic|CR-V|HR-V|Pilot|Passport|Jazz|Fit|Odyssey|Stepwgn|Freed|Element|Insight|Legend|Stream|Integra|Ridgeline|ZR-V'],
  ['Mazda', 'Мазда', '2|3|6|CX-3|CX-30|CX-5|CX-7|CX-8|CX-9|CX-50|CX-60|CX-70|CX-80|CX-90|MX-5|Demio|Axela|Atenza|Premacy|BT-50'],
  ['Mitsubishi', 'Мицубиси Митсубиси', 'Outlander|ASX|Pajero|Pajero Sport|Eclipse Cross|Lancer|Galant|Colt|Carisma|Grandis|Delica|L200|Xpander'],
  ['Subaru', 'Субару', 'Forester|Outback|Legacy|Impreza|XV|Crosstrek|WRX|BRZ|Tribeca|Levorg|Ascent|Solterra'],
  ['Suzuki', 'Сузуки', 'Vitara|Grand Vitara|SX4|S-Cross|Swift|Jimny|Liana|Ignis|Baleno|Alto|Wagon R|Escudo|Every'],
  ['Daihatsu', 'Дайхатсу', 'Terios|Mira|Move|Tanto|Hijet|Atrai|Boon|Rocky|Copen'],
  ['Isuzu', 'Исузу', 'D-Max|MU-X|Trooper|Bighorn|N-Series'],
  ['Kia', 'Киа', 'Rio|Ceed|Cerato|K3|K4|K5|K7|K8|K9|Optima|Soul|Picanto|Venga|Sportage|Sorento|Mohave|Seltos|Carnival|Stinger|Telluride|Niro|EV3|EV5|EV6|EV9'],
  ['Hyundai', 'Хёндай Хендай Хундай Хюндай', 'Solaris|Accent|Elantra|Sonata|i20|i30|i40|Getz|Matrix|Creta|Tucson|Santa Fe|Palisade|ix35|Terracan|Kona|Venue|Starex|Staria|Ioniq|Ioniq 5|Ioniq 6|Porter'],
  ['Genesis', 'Дженезис Генезис', 'G70|G80|G90|GV60|GV70|GV80'],
  ['SsangYong', 'Ссангйонг Сангйонг KGM', 'Actyon|Kyron|Rexton|Korando|Musso|Tivoli|Torres|Rodius'],
  ['Daewoo', 'Дэу Деу', 'Nexia|Matiz|Gentra|Espero|Leganza|Lanos|Nubira'],
  ['Renault', 'Рено', 'Logan|Sandero|Duster|Kaptur|Captur|Arkana|Megane|Scenic|Fluence|Koleos|Clio|Laguna|Talisman|Symbol|Latitude|Kangoo|Master|Trafic|Espace'],
  ['Peugeot', 'Пежо', '106|107|108|206|207|208|301|306|307|308|405|406|407|408|508|2008|3008|4007|4008|5008|Partner|Rifter|Expert|Traveller|Boxer'],
  ['Citroën', 'Ситроен Citroen', 'C1|C2|C3|C3 Aircross|C4|C4 Aircross|C4 Picasso|C5|C5 Aircross|C5 X|C6|Berlingo|Jumpy|SpaceTourer|Jumper'],
  ['Opel', 'Опель', 'Astra|Corsa|Vectra|Insignia|Zafira|Meriva|Mokka|Antara|Crossland|Grandland|Frontera|Combo|Vivaro|Movano'],
  ['Ford', 'Форд', 'Focus|Mondeo|Fiesta|Fusion|Escort|Sierra|Scorpio|S-Max|Galaxy|C-Max|EcoSport|Kuga|Escape|Edge|Explorer|Expedition|Mustang|Mustang Mach-E|Bronco|Ranger|F-150|Transit|Transit Custom|Tourneo'],
  ['Chevrolet', 'Шевроле Chevy', 'Niva|Aveo|Lacetti|Cruze|Cobalt|Spark|Lanos|Epica|Malibu|Orlando|Captiva|Trailblazer|Tracker|Traverse|Equinox|Tahoe|Suburban|Silverado|Camaro|Corvette|Bolt'],
  ['Cadillac', 'Кадиллак', 'Escalade|CTS|ATS|SRX|XT4|XT5|XT6|CT4|CT5|CT6|Lyriq'],
  ['Jeep', 'Джип', 'Wrangler|Cherokee|Grand Cherokee|Compass|Renegade|Gladiator|Wagoneer|Avenger'],
  ['Dodge', 'Додж', 'Challenger|Charger|Durango|Caliber|Journey|Nitro|Caravan|Viper|Hornet'],
  ['Chrysler', 'Крайслер', '300|200|PT Cruiser|Sebring|Pacifica|Voyager|Crossfire|Neon'],
  ['Volvo', 'Вольво', 'S40|S60|S70|S80|S90|V40|V50|V60|V70|V90|XC40|XC60|XC70|XC90|C30|C40|EX30|EX90'],
  ['Land Rover', 'Ленд Ровер Лэнд Ровер', 'Defender|Discovery|Discovery Sport|Freelander|Range Rover|Range Rover Sport|Range Rover Evoque|Range Rover Velar'],
  ['Jaguar', 'Ягуар', 'XE|XF|XJ|X-Type|S-Type|F-Type|F-Pace|E-Pace|I-Pace|XK'],
  ['Porsche', 'Порше', '911|718 Boxster|718 Cayman|Boxster|Cayman|Cayenne|Macan|Panamera|Taycan|944|928'],
  ['MINI', 'Мини', 'Cooper|Clubman|Countryman|Paceman|Aceman'],
  ['Fiat', 'Фиат', '500|500L|500X|Panda|Punto|Grande Punto|Tipo|Bravo|Albea|Linea|Doblo|Ducato|Talento|Fullback'],
  ['Alfa Romeo', 'Альфа Ромео', 'Giulia|Giulietta|Stelvio|Tonale|Junior|MiTo|147|156|159|166|Brera|Spider'],
  ['SEAT', 'Сеат', 'Leon|Ibiza|Toledo|Altea|Alhambra|Ateca|Arona|Tarraco'],
  ['Tesla', 'Тесла', 'Model 3|Model Y|Model S|Model X|Cybertruck|Roadster'],
  ['Haval', 'Хавал Хавейл', 'Jolion|F7|F7x|Dargo|M6|H2|H3|H5|H6|H7|H8|H9'],
  ['Chery', 'Чери', 'Tiggo 2|Tiggo 3|Tiggo 4|Tiggo 5|Tiggo 7|Tiggo 7L|Tiggo 8|Tiggo 9|Arrizo 5|Arrizo 8|Amulet|Bonus|Fora|IndiS|Kimo'],
  ['Geely', 'Джили', 'Coolray|Atlas|Cityray|Monjaro|Okavango|Tugella|Preface|Emgrand|EX5|EX2|MK|GC6|Vision|Azkarra'],
  ['Changan', 'Чанган', 'CS35|CS55|CS75|CS85|CS95|Alsvin|Eado|Lamore|UNI-K|UNI-T|UNI-V|UNI-S|UNI-Z|Hunter|Star Truck'],
  ['Great Wall', 'Грейт Вол Грейт Уолл GWM', 'Hover|Safe|Wingle|Poer|Poer KingKong'],
  ['Tank', 'Танк', '300|400|500|700'],
  ['Exeed', 'Эксид', 'LX|TXL|VX|RX|ES|ET'],
  ['Omoda', 'Омода', 'C5|S5|C7|C9|E5'],
  ['Jaecoo', 'Джейку Джейко', 'J5|J7|J8'],
  ['Jetour', 'Джетур', 'Dashing|X70|X90|T1|T2'],
  ['Belgee', 'Белджи', 'X50|X70|S50|X80'],
  ['Tenet', 'Тенет', 'T4|T7|T8'],
  ['BYD', 'БИД Бивайди', 'Atto 3|Dolphin|Seal|Seal U|Han|Tang|Song|Yuan|Qin|Seagull|Destroyer 05|F3|S6'],
  ['GAC', 'ГАК', 'GS3|GS4|GS5|GS8|GN6|M8|Empow|Emkoo|Aion Y'],
  ['FAW', 'ФАВ', 'Besturn B50|Bestune B70|Bestune T55|Bestune T77|Bestune T99|Bestune NAT'],
  ['JAC', 'Джак Джейак', 'J7|JS3|JS4|JS6|S3|S5|T6|T8|T9'],
  ['Dongfeng', 'Дунфэн Донгфен', 'AX7|580|DF6|Rich 6|Shine|Aeolus Huge'],
  ['Lifan', 'Лифан', 'Solano|Smily|Breez|Cebrium|X50|X60|X70|Myway|Murman'],
  ['Voyah', 'Воя Войя', 'Free|Dream|Passion'],
  ['Zeekr', 'Зикр Зикер', '001|007|009|7X|X|Mix'],
  ['Li Auto', 'Лисян Ли Авто Lixiang', 'L6|L7|L8|L9|One|Mega'],
]

const modelAliases = {
  'BMW 5 Series': '5 серия 5 серии 5er',
  'Toyota Camry': 'Камри Кэмри', 'Toyota Corolla': 'Королла', 'Toyota RAV4': 'Рав4 Рав 4',
  'Kia Rio': 'Рио', 'Kia Ceed': 'Сид Ceed', 'Kia Sportage': 'Спортейдж',
  'Hyundai Solaris': 'Солярис', 'Hyundai Creta': 'Крета', 'Hyundai Sonata': 'Соната',
  'Nissan Qashqai': 'Кашкай', 'Nissan X-Trail': 'Икс Трейл Х Трейл',
  'Volkswagen Polo': 'Поло', 'Volkswagen Golf': 'Гольф', 'Volkswagen Tiguan': 'Тигуан',
  'Škoda Octavia': 'Октавия', 'Škoda Rapid': 'Рапид', 'Škoda Kodiaq': 'Кодиак',
  'Renault Logan': 'Логан', 'Renault Duster': 'Дастер', 'Mitsubishi Outlander': 'Аутлендер',
  'LADA Granta': 'Гранта', 'LADA Vesta': 'Веста', 'LADA Iskra': 'Искра', 'LADA Aura': 'Аура',
  'LADA Largus': 'Ларгус', 'LADA Niva Legend': 'Нива Легенд', 'LADA Niva Travel': 'Нива Тревел',
  'LADA Kalina': 'Калина', 'LADA Priora': 'Приора', 'LADA Samara': 'Самара',
  'Haval Jolion': 'Джолион', 'Haval Dargo': 'Дарго',
  'Geely Coolray': 'Кулрей', 'Geely Atlas': 'Атлас', 'Geely Monjaro': 'Монджаро',
}

function normalized(text) {
  return text.toLocaleLowerCase('ru').replaceAll('ё', 'е').normalize('NFD')
    .replace(/\p{M}+/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

const catalog = makeModels.flatMap(([make, aliases, models]) => models.split('|').map((model) => {
  const name = `${make} ${model}`
  const key = normalized(name)
  const words = normalized(`${name} ${aliases} ${modelAliases[name] || ''}`).split(' ')
  return { name, key, words, compact: key.replaceAll(' ', '') }
}))

export function suggestVehicleModels(value) {
  const query = normalized(value)
  if (query.length < 2) return []
  const words = query.split(' ')
  const compact = query.replaceAll(' ', '')
  const matches = catalog.filter((entry) => entry.key !== query && (
    words.every((word) => entry.words.some((entryWord) => entryWord.startsWith(word))) || entry.compact.startsWith(compact)
  ))
  matches.sort((first, second) => Number(second.key.startsWith(query)) - Number(first.key.startsWith(query)))
  return matches.slice(0, 10).map(({ name }) => name)
}
