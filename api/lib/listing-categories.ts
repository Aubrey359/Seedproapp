// What can be sold on Shamba Sokoni, and what the Sell form asks for each kind.
//
// Everything about a category lives in one record (stored in the
// listingCategories collection, seeded from DEFAULT_CATEGORIES below):
// its subcategories and suggested products, the selling units it offers,
// and the extra fields ("specs") it asks for. The website builds the Sell
// form, the Shop filters and the product cards from these records, and the
// server validates listings against them, so adding a category or a field is
// a data change (Admin → Categories), not a code change.

export type FieldType = "text" | "number" | "select" | "yesno" | "textarea" | "date";

export interface FieldDef {
  key: string;            // stored as listing.specs[key]
  label: string;
  type: FieldType;
  options?: string[];     // for select
  required?: boolean;
  placeholder?: string;
  hint?: string;
  suffix?: string;        // shown after a number, e.g. "cm"
  min?: number;
  max?: number;
  onlyFor?: string[];     // only these subcategory slugs
  notFor?: string[];      // all subcategories except these
  showIf?: { key: string; values: string[] }; // only when another field has one of these values
  optional?: boolean;     // tucked under "More details (optional)"
  filter?: boolean;       // offered as a Shop filter
  card?: boolean;         // shown on product cards
  yesLabel?: string;      // for yesno on cards/filters, e.g. "Grafted"
}

export interface Subcategory {
  slug: string;
  name: string;
  products?: string[];    // suggestions for the product name
  units?: string[];       // overrides the category's units
  defaults?: Record<string, string>; // prefilled spec values
}

export interface CategoryDef {
  slug: string;
  name: string;
  short?: string;         // one line under the name on the category tile
  icon?: string;          // sprite icon name, without "i-"
  order?: number;
  active?: boolean;
  productLabel?: string;  // label for the product name field
  productPlaceholder?: string;
  variety?: { label: string; placeholder?: string } | null; // null = no variety field
  units: string[];        // unit values from UNITS (first is the default)
  customUnit?: boolean;   // allow "Other unit…"
  packPricing?: boolean;  // allow "KSh 50 for 3 cobs"
  minOrder?: boolean;     // ask for a minimum order
  quantityLabel?: string; // "{units}" is replaced with the plural unit name
  priceLabel?: string;    // "{unit}" is replaced with the unit name
  unitLabel?: string;     // label of the unit picker, e.g. "Pricing method"
  descriptionPlaceholder?: string;
  subcategories: Subcategory[];
  fields: FieldDef[];
}

// Every selling unit the site knows. Categories pick from these; sellers
// can also type their own where a category allows it.
export const UNITS: Record<string, { label: string; plural: string }> = {
  kg: { label: "Kilogram (kg)", plural: "kg" },
  g: { label: "Gram (g)", plural: "g" },
  tonne: { label: "Tonne", plural: "tonnes" },
  "90 kg bag": { label: "90 kg bag", plural: "90 kg bags" },
  "70 kg bag": { label: "70 kg bag", plural: "70 kg bags" },
  "50 kg bag": { label: "50 kg bag", plural: "50 kg bags" },
  "25 kg bag": { label: "25 kg bag", plural: "25 kg bags" },
  "10 kg bag": { label: "10 kg bag", plural: "10 kg bags" },
  bag: { label: "Bag", plural: "bags" },
  crate: { label: "Crate", plural: "crates" },
  bunch: { label: "Bunch", plural: "bunches" },
  piece: { label: "Piece", plural: "pieces" },
  cob: { label: "Cob", plural: "cobs" },
  head: { label: "Head", plural: "heads" },
  debe: { label: "Debe (tin)", plural: "debes" },
  dozen: { label: "Dozen", plural: "dozens" },
  tray: { label: "Tray", plural: "trays" },
  litre: { label: "Litre", plural: "litres" },
  bale: { label: "Bale", plural: "bales" },
  seedling: { label: "Seedling", plural: "seedlings" },
  cutting: { label: "Cutting", plural: "cuttings" },
  bundle: { label: "Bundle", plural: "bundles" },
  packet: { label: "Packet", plural: "packets" },
  jar: { label: "Jar", plural: "jars" },
  item: { label: "Item", plural: "items" },
  set: { label: "Set", plural: "sets" },
  pair: { label: "Pair", plural: "pairs" },
  animal: { label: "Animal", plural: "animals" },
  group: { label: "Group / flock", plural: "groups" },
  acre: { label: "Per acre", plural: "acres" },
  hour: { label: "Per hour", plural: "hours" },
  day: { label: "Per day", plural: "days" },
  job: { label: "Fixed price (per job)", plural: "jobs" },
  trip: { label: "Per trip", plural: "trips" },
  km: { label: "Per km", plural: "km" },
  sample: { label: "Per sample", plural: "samples" },
  visit: { label: "Per visit", plural: "visits" },
  "pickup load": { label: "Pickup load", plural: "pickup loads" },
  "lorry load": { label: "Lorry load", plural: "lorry loads" },
  wheelbarrow: { label: "Wheelbarrow", plural: "wheelbarrows" },
};

const MANURES = ["farmyard-manure", "chicken-manure", "cow-manure", "goat-manure"];
const ANIMALS = ["poultry", "cattle", "goats", "sheep", "pigs"];
const FORAGE = ["hay", "silage", "lucerne"];

export const DEFAULT_CATEGORIES: CategoryDef[] = [
  {
    slug: "produce", name: "Farm Produce", short: "Crops, fruits, vegetables, grains", icon: "wheat", order: 1,
    productLabel: "Crop / product", productPlaceholder: "e.g. Maize",
    variety: { label: "Variety / type", placeholder: "e.g. Green maize, Hass" },
    units: ["kg", "tonne", "90 kg bag", "50 kg bag", "crate", "bunch", "piece", "cob", "head", "debe", "dozen", "litre"],
    customUnit: true, packPricing: true, minOrder: true,
    quantityLabel: "How many {units} do you have?",
    descriptionPlaceholder: "Quality, harvest date, how you store it, delivery options…",
    subcategories: [
      { slug: "cereals", name: "Cereals and grains", products: ["Maize", "Rice", "Wheat", "Sorghum", "Millet", "Barley", "Oats"] },
      { slug: "fruits", name: "Fruits", products: ["Avocado", "Mango", "Banana", "Pineapple", "Passion fruit", "Orange", "Watermelon", "Pawpaw", "Tree tomato", "Lemon", "Apple"] },
      { slug: "vegetables", name: "Vegetables", products: ["Tomato", "Onion", "Cabbage", "Sukuma Wiki", "Spinach", "Kale", "Carrot", "Capsicum", "French Beans", "Cauliflower", "Broccoli", "Managu", "Terere", "Kunde", "Lettuce", "Courgette"] },
      { slug: "legumes", name: "Legumes and pulses", products: ["Beans", "Green grams (ndengu)", "Cowpeas", "Pigeon peas", "Peas", "Soybeans", "Lentils"] },
      { slug: "tubers", name: "Tubers and roots", products: ["Potato", "Sweet Potato", "Cassava", "Arrowroot", "Yam"] },
      { slug: "herbs", name: "Herbs and spices", products: ["Coriander (dhania)", "Ginger", "Garlic", "Chilli", "Rosemary", "Mint", "Turmeric"] },
      { slug: "nuts", name: "Nuts and seeds", products: ["Macadamia", "Cashew", "Groundnuts", "Sunflower seed", "Simsim (sesame)", "Chia"] },
      { slug: "other-produce", name: "Other produce", products: ["Coffee", "Tea", "Pyrethrum", "Sugarcane", "Cotton"] },
    ],
    fields: [
      { key: "condition", label: "Condition", type: "select", options: ["Fresh", "Dry", "Processed"], required: true, filter: true, card: true },
      { key: "grade", label: "Grade", type: "select", options: ["Grade 1", "Grade 2", "Mixed"], optional: true },
      { key: "organic", label: "Grown organically?", type: "yesno", optional: true, filter: true, card: true, yesLabel: "Organic" },
      { key: "harvestDate", label: "Harvest date", type: "date", optional: true },
    ],
  },
  {
    slug: "seedlings", name: "Seedlings & Planting Materials", short: "Seedlings, cuttings, seeds", icon: "sprout", order: 2,
    productLabel: "Plant / crop name", productPlaceholder: "e.g. Avocado",
    variety: { label: "Variety", placeholder: "e.g. Hass, Anna F1" },
    units: ["seedling", "tray"], customUnit: true, packPricing: false, minOrder: true,
    quantityLabel: "How many {units} do you have?",
    descriptionPlaceholder: "How they were raised, when they're ready to transplant, delivery…",
    subcategories: [
      { slug: "fruit-seedlings", name: "Fruit seedlings", products: ["Avocado", "Mango", "Orange", "Passion fruit", "Pawpaw", "Apple", "Tree tomato", "Strawberry", "Dragon fruit", "Watermelon", "Macadamia", "Banana (tissue culture)", "Lemon"] },
      { slug: "vegetable-seedlings", name: "Vegetable seedlings", products: ["Tomato", "Cabbage", "Sukuma Wiki", "Spinach", "Capsicum", "Peppers (chilli)", "Onion", "Kale", "Cauliflower", "Broccoli", "Lettuce", "Beetroot", "Cucumber", "Courgette (zucchini)", "Terere (amaranthus)", "Managu (giant nightshade)"] },
      { slug: "tree-seedlings", name: "Tree seedlings", products: ["Grevillea", "Eucalyptus", "Cypress", "Pine", "Bamboo", "Moringa", "Croton"] },
      { slug: "flower-seedlings", name: "Flower seedlings", products: ["Roses", "Marigold", "Bougainvillea", "Hibiscus"] },
      { slug: "coffee-seedlings", name: "Coffee seedlings", products: ["Coffee"] },
      { slug: "tea-seedlings", name: "Tea seedlings", products: ["Tea"] },
      { slug: "forestry-seedlings", name: "Forestry seedlings", products: ["Mukau (Melia)", "Mvule", "Cedar", "Acacia", "Neem"] },
      { slug: "cuttings", name: "Plant cuttings", products: ["Sweet potato vines", "Cassava cuttings", "Napier grass splits", "Sugarcane setts"], units: ["cutting", "bundle"] },
      { slug: "grafted", name: "Grafted seedlings", products: ["Avocado", "Mango", "Orange", "Apple", "Macadamia"], defaults: { grafted: "yes" } },
      { slug: "seeds", name: "Seeds for planting", products: ["Maize seed", "Bean seed", "Vegetable seed", "Grass seed", "Sunflower seed"], units: ["packet", "kg", "g"] },
    ],
    fields: [
      { key: "age", label: "Seedling age", type: "text", placeholder: "e.g. 6 weeks, 8 months", required: true, notFor: ["seeds", "cuttings"], card: true },
      { key: "height", label: "Seedling height", type: "number", suffix: "cm", min: 1, max: 1000, optional: true, notFor: ["seeds", "cuttings"] },
      { key: "grafted", label: "Grafted?", type: "yesno", required: true, onlyFor: ["fruit-seedlings", "grafted"], filter: true, card: true, yesLabel: "Grafted" },
      { key: "trayPrice", label: "Price per tray (if you sell trays)", type: "number", suffix: "KSh", min: 1, optional: true, onlyFor: ["vegetable-seedlings", "flower-seedlings", "tree-seedlings", "forestry-seedlings", "tea-seedlings", "coffee-seedlings"] },
      { key: "traySize", label: "Tray size", type: "select", options: ["50 seedlings", "72 seedlings", "100 seedlings", "128 seedlings", "200 seedlings"], optional: true, onlyFor: ["vegetable-seedlings", "flower-seedlings", "tree-seedlings", "forestry-seedlings", "tea-seedlings", "coffee-seedlings"] },
      { key: "packetSize", label: "Packet size", type: "text", placeholder: "e.g. 50 g, 2 kg", onlyFor: ["seeds"], card: true },
      { key: "certified", label: "Certified seed (KEPHIS)?", type: "yesno", onlyFor: ["seeds"], filter: true, card: true, yesLabel: "Certified" },
      { key: "registeredNursery", label: "KEPHIS-registered nursery?", type: "yesno", optional: true, notFor: ["seeds"], yesLabel: "Registered nursery" },
    ],
  },
  {
    slug: "fertilisers", name: "Fertilisers & Soil Inputs", short: "Fertiliser, manure, compost, lime", icon: "shovel", order: 3,
    productLabel: "Product name", productPlaceholder: "e.g. DAP, cow manure",
    variety: null,
    units: ["50 kg bag", "25 kg bag", "10 kg bag", "kg", "tonne", "litre"], customUnit: true, minOrder: true,
    quantityLabel: "How many {units} do you have?",
    descriptionPlaceholder: "What it's best for, how to apply it, delivery…",
    subcategories: [
      { slug: "organic-fertiliser", name: "Organic fertiliser", products: ["Organic fertiliser pellets", "Bokashi", "Bone meal", "Liquid organic fertiliser"], defaults: { nature: "Organic" } },
      { slug: "inorganic-fertiliser", name: "Inorganic fertiliser", products: ["DAP", "CAN", "NPK 17:17:17", "NPK 23:23:0", "Urea", "SSP", "TSP", "MAP", "Foliar feed"], defaults: { nature: "Inorganic" } },
      { slug: "compost", name: "Compost", products: ["Compost"], defaults: { nature: "Organic", form: "Compost" } },
      { slug: "farmyard-manure", name: "Farmyard manure", products: ["Farmyard manure"], units: ["50 kg bag", "90 kg bag", "tonne", "pickup load", "lorry load", "wheelbarrow"], defaults: { nature: "Organic" } },
      { slug: "chicken-manure", name: "Chicken manure", products: ["Chicken manure"], units: ["50 kg bag", "90 kg bag", "tonne", "pickup load", "lorry load"], defaults: { nature: "Organic" } },
      { slug: "cow-manure", name: "Cow manure", products: ["Cow manure"], units: ["50 kg bag", "90 kg bag", "tonne", "pickup load", "lorry load", "wheelbarrow"], defaults: { nature: "Organic" } },
      { slug: "goat-manure", name: "Goat manure", products: ["Goat manure"], units: ["50 kg bag", "90 kg bag", "tonne", "pickup load", "lorry load"], defaults: { nature: "Organic" } },
      { slug: "vermicompost", name: "Vermicompost", products: ["Vermicompost", "Vermi-juice (worm tea)"], defaults: { nature: "Organic" } },
      { slug: "soil-conditioners", name: "Soil conditioners", products: ["Biochar", "Gypsum", "Humic acid", "Cocopeat"] },
      { slug: "lime", name: "Lime", products: ["Agricultural lime", "Dolomitic lime"], defaults: { nature: "Inorganic", form: "Powder" } },
    ],
    fields: [
      { key: "nature", label: "Organic or inorganic", type: "select", options: ["Organic", "Inorganic"], required: true, filter: true, card: true },
      { key: "source", label: "Manure source", type: "text", placeholder: "e.g. dairy cows, layers", onlyFor: MANURES, required: true },
      { key: "form", label: "Form", type: "select", options: ["Powder", "Granules", "Pellets", "Liquid", "Compost", "Solid / raw"], required: true, filter: true, card: true },
      { key: "decomposed", label: "Well decomposed and ready to use?", type: "yesno", onlyFor: [...MANURES, "compost", "vermicompost"], card: true, yesLabel: "Ready to use" },
      { key: "brand", label: "Brand", type: "text", placeholder: "e.g. Yara, MEA", optional: true, notFor: MANURES },
      { key: "npk", label: "Nutrient content (NPK)", type: "text", placeholder: "e.g. 17:17:17", optional: true, onlyFor: ["inorganic-fertiliser", "organic-fertiliser"] },
      { key: "packaging", label: "Packaging", type: "text", placeholder: "e.g. sealed 50 kg bags", optional: true },
    ],
  },
  {
    slug: "feeds", name: "Animal Feeds", short: "Dairy meal, poultry feed, hay, silage", icon: "package", order: 4,
    productLabel: "Feed name", productPlaceholder: "e.g. Layers mash",
    variety: null,
    units: ["50 kg bag", "70 kg bag", "10 kg bag", "kg", "tonne"], customUnit: true, minOrder: true,
    quantityLabel: "How many {units} do you have?",
    descriptionPlaceholder: "Ingredients, protein content, which animals it suits, delivery…",
    subcategories: [
      { slug: "dairy-meal", name: "Dairy meal", products: ["Dairy meal", "Calf pellets", "Dairy cubes"], defaults: { animal: "Dairy cattle" } },
      { slug: "poultry-feeds", name: "Poultry feeds", products: ["Layers mash", "Chick mash", "Growers mash", "Broiler starter", "Broiler finisher", "Kienyeji mash"] },
      { slug: "pig-feeds", name: "Pig feeds", products: ["Sow and weaner meal", "Pig finisher", "Creep pellets"], defaults: { animal: "Pigs" } },
      { slug: "fish-feeds", name: "Fish feeds", products: ["Floating fish pellets", "Fingerling starter"], defaults: { animal: "Fish" } },
      { slug: "hay", name: "Hay", products: ["Rhodes grass hay", "Boma Rhodes hay", "Brachiaria hay", "Napier hay"], units: ["bale", "tonne", "lorry load"] },
      { slug: "silage", name: "Silage", products: ["Maize silage", "Napier silage", "Sorghum silage"], units: ["tonne", "kg", "50 kg bag", "90 kg bag", "lorry load"] },
      { slug: "lucerne", name: "Lucerne", products: ["Lucerne hay", "Fresh lucerne", "Lucerne pellets"], units: ["bale", "kg", "tonne"] },
      { slug: "supplements", name: "Animal supplements", products: ["Mineral lick", "Dairy premix", "Vitamins", "Molasses"], units: ["kg", "10 kg bag", "litre", "piece"] },
      { slug: "other-feeds", name: "Other animal feeds", products: ["Maize germ", "Wheat bran", "Pollard", "Cotton seed cake", "Sunflower cake"] },
    ],
    fields: [
      { key: "animal", label: "For which animals?", type: "select", options: ["Dairy cattle", "Beef cattle", "Layers", "Broilers", "Kienyeji chicken", "Pigs", "Fish", "Goats", "Sheep", "Rabbits", "Dogs", "All livestock"], required: true, filter: true, card: true },
      { key: "feedType", label: "Feed type", type: "select", options: ["Mash", "Pellets", "Crumbs", "Concentrate", "Cake / meal", "Mineral lick", "Liquid", "Other"], required: true, notFor: FORAGE, filter: true },
      { key: "formulation", label: "Formulation / stage", type: "select", options: ["Starter", "Grower", "Finisher", "Layers", "Lactating", "Dry cow", "General"], optional: true, notFor: FORAGE },
      { key: "baleWeight", label: "Weight per bale", type: "number", suffix: "kg", min: 1, max: 1000, onlyFor: ["hay", "lucerne"], card: true },
      { key: "brand", label: "Brand", type: "text", placeholder: "e.g. Unga, Sigma", optional: true, notFor: FORAGE },
      { key: "packaging", label: "Packaging size", type: "text", placeholder: "e.g. 70 kg bag", optional: true },
    ],
  },
  {
    slug: "equipment", name: "Farm Equipment & Tools", short: "Tools, pumps, sprayers, machinery", icon: "wrench", order: 5,
    productLabel: "Equipment name", productPlaceholder: "e.g. Knapsack sprayer",
    variety: null,
    units: ["item", "set", "pair"], customUnit: true, minOrder: false,
    quantityLabel: "How many {units} do you have?", priceLabel: "Price per {unit}",
    descriptionPlaceholder: "Size, what's included, how long it's been used, any faults…",
    subcategories: [
      { slug: "hand-tools", name: "Hand tools", products: ["Jembe", "Panga", "Fork jembe", "Rake", "Pruning shears", "Wheelbarrow", "Spade"] },
      { slug: "irrigation", name: "Irrigation equipment", products: ["Drip kit", "Sprinkler", "Hose pipe", "Water tank", "Rain gun"] },
      { slug: "sprayers", name: "Sprayers", products: ["Knapsack sprayer", "Motorised sprayer", "Boom sprayer"] },
      { slug: "greenhouse", name: "Greenhouse equipment", products: ["Greenhouse kit", "Greenhouse polythene", "Shade net", "Trellising twine"] },
      { slug: "machinery", name: "Machinery", products: ["Tractor", "Plough", "Harrow", "Planter", "Chaff cutter", "Maize sheller", "Posho mill", "Milking machine"] },
      { slug: "water-pumps", name: "Water pumps", products: ["Petrol water pump", "Solar water pump", "Electric water pump", "Treadle pump"] },
      { slug: "accessories", name: "Farm accessories", products: ["Feeders and drinkers", "Incubator", "Beehive", "Milk can", "Crates", "Tarpaulin"] },
      { slug: "used-equipment", name: "Used equipment", products: ["Tractor", "Water pump", "Sprayer", "Chaff cutter"], defaults: { condition: "Used" } },
    ],
    fields: [
      { key: "condition", label: "Condition", type: "select", options: ["New", "Used", "Refurbished"], required: true, filter: true, card: true },
      { key: "brand", label: "Brand", type: "text", placeholder: "e.g. Honda, Solo", card: true },
      { key: "model", label: "Model", type: "text", placeholder: "e.g. WB20XT", optional: true },
      { key: "power", label: "Power source", type: "select", options: ["Manual", "Petrol", "Diesel", "Electric", "Solar"], optional: true, onlyFor: ["machinery", "water-pumps", "sprayers", "irrigation", "used-equipment"], filter: true },
      { key: "capacity", label: "Size / capacity", type: "text", placeholder: "e.g. 20 litres, 2 HP, 1,000 litres", optional: true },
      { key: "year", label: "Year made", type: "number", min: 1950, max: 2100, optional: true, onlyFor: ["machinery", "used-equipment"] },
      { key: "warranty", label: "Warranty", type: "text", placeholder: "e.g. 6 months", optional: true },
    ],
  },
  {
    slug: "services", name: "Agricultural Services", short: "Ploughing, tractor hire, spraying, labour", icon: "tractor", order: 6,
    productLabel: "Service name", productPlaceholder: "e.g. Ploughing",
    variety: null,
    units: ["acre", "hour", "day", "job"], customUnit: true, minOrder: true,
    unitLabel: "Pricing method",
    quantityLabel: "How much work can you take on? (in {units})",
    priceLabel: "Price per {unit}",
    descriptionPlaceholder: "What the service includes, the equipment you use, how to book…",
    subcategories: [
      { slug: "ploughing", name: "Ploughing services", products: ["Ploughing", "Harrowing", "Ridging", "Land clearing"], units: ["acre", "hour", "job"] },
      { slug: "tractor-hire", name: "Tractor hire", products: ["Tractor hire", "Tractor with trailer"], units: ["hour", "day", "acre", "job"] },
      { slug: "transport", name: "Transport and delivery", products: ["Produce transport", "Lorry hire", "Pickup hire", "Boda boda delivery"], units: ["trip", "km", "day", "job"] },
      { slug: "spraying", name: "Spraying services", products: ["Crop spraying", "Drone spraying", "Livestock spraying"], units: ["acre", "hour", "job"] },
      { slug: "labour", name: "Farm labour", products: ["Weeding", "Planting", "Harvesting", "Pruning", "Casual labour"], units: ["day", "hour", "acre", "job"] },
      { slug: "soil-testing", name: "Soil testing", products: ["Soil testing", "Water testing"], units: ["sample", "job"] },
      { slug: "consultancy", name: "Agricultural consultancy", products: ["Agronomy advice", "Vet services", "Farm planning", "Greenhouse setup"], units: ["visit", "hour", "day", "job"] },
      { slug: "other-services", name: "Other services", products: [], units: ["job", "hour", "day"] },
    ],
    fields: [
      { key: "coverage", label: "Service coverage area", type: "text", placeholder: "e.g. Murang'a and Kiambu", required: true, card: true },
      { key: "availability", label: "Availability", type: "select", options: ["Available now", "Weekdays", "Weekends", "Any day", "By booking only"], required: true, filter: true, card: true },
      { key: "negotiable", label: "Price is negotiable?", type: "yesno", filter: true, card: true, yesLabel: "Negotiable" },
      { key: "equipment", label: "Equipment you use", type: "text", placeholder: "e.g. Massey Ferguson 375, 3-disc plough", optional: true },
      { key: "experience", label: "Years of experience", type: "number", suffix: "years", min: 0, max: 80, optional: true },
    ],
  },
  {
    slug: "livestock", name: "Livestock & Animal Products", short: "Animals, eggs, milk, honey", icon: "egg", order: 7,
    productLabel: "Animal / product", productPlaceholder: "e.g. Dairy cow, eggs",
    variety: null,
    units: ["animal", "pair", "group"], customUnit: true, minOrder: true,
    quantityLabel: "How many {units} do you have?",
    descriptionPlaceholder: "Health, feeding, milk yield, why you're selling…",
    subcategories: [
      { slug: "poultry", name: "Poultry", products: ["Kienyeji chicken", "Improved kienyeji", "Layers", "Broilers", "Day-old chicks", "Ducks", "Turkeys", "Quails", "Guinea fowl"] },
      { slug: "cattle", name: "Cattle", products: ["Dairy cow", "In-calf heifer", "Heifer", "Bull", "Calf", "Beef cattle"] },
      { slug: "goats", name: "Goats", products: ["Dairy goat", "Meat goat", "Buck", "Kid"] },
      { slug: "sheep", name: "Sheep", products: ["Ewe", "Ram", "Lamb"] },
      { slug: "pigs", name: "Pigs", products: ["Piglet", "Weaner", "Sow", "Boar", "Porker"] },
      { slug: "eggs", name: "Eggs", products: ["Eggs"], units: ["tray", "crate", "dozen", "piece"] },
      { slug: "milk", name: "Milk", products: ["Fresh milk", "Mala (fermented milk)", "Yoghurt"], units: ["litre"] },
      { slug: "honey", name: "Honey", products: ["Honey", "Honeycomb", "Beeswax"], units: ["kg", "jar", "litre"] },
      { slug: "other-animal-products", name: "Other animal products", products: ["Rabbits", "Fish", "Hides and skins", "Ghee"], units: ["piece", "kg", "litre", "animal"] },
    ],
    fields: [
      { key: "breed", label: "Breed", type: "text", placeholder: "e.g. Friesian, Galla, Kuroiler", required: true, onlyFor: ANIMALS, card: true },
      { key: "age", label: "Age", type: "text", placeholder: "e.g. 8 months, 2 years", required: true, onlyFor: ANIMALS, card: true },
      { key: "gender", label: "Gender", type: "select", options: ["Female", "Male", "Mixed"], required: true, onlyFor: ANIMALS, filter: true },
      { key: "vaccinated", label: "Vaccinated?", type: "yesno", onlyFor: ANIMALS, filter: true, card: true, yesLabel: "Vaccinated" },
      { key: "pregnant", label: "Pregnant / in-calf?", type: "yesno", optional: true, onlyFor: ["cattle", "goats", "sheep", "pigs"], card: true, yesLabel: "In-calf / pregnant" },
      { key: "milkYield", label: "Milk per day", type: "number", suffix: "litres", min: 0, max: 100, optional: true, onlyFor: ["cattle", "goats"] },
      { key: "health", label: "Health / vaccination details", type: "textarea", placeholder: "e.g. dewormed in March, vaccinated against FMD", optional: true, onlyFor: ANIMALS },
      { key: "eggType", label: "Type of eggs", type: "select", options: ["Kienyeji", "Grade / layers", "Quail", "Duck", "Other"], required: true, onlyFor: ["eggs"], filter: true, card: true },
      { key: "milkType", label: "Type of milk", type: "select", options: ["Cow", "Goat", "Camel", "Sheep"], required: true, onlyFor: ["milk"], filter: true, card: true },
      { key: "processing", label: "Processing", type: "select", options: ["Raw", "Pasteurised", "Fermented"], optional: true, onlyFor: ["milk"] },
      { key: "honeyType", label: "Type of honey", type: "select", options: ["Raw", "Filtered", "Comb honey"], optional: true, onlyFor: ["honey"], card: true },
    ],
  },
];

// ── Helpers shared by the server ─────────────────────────────

export function unitPlural(unit: string, n = 2): string {
  if (n === 1) return unit;
  return UNITS[unit]?.plural || (unit.endsWith("s") ? unit : unit + "s");
}

export function fieldApplies(f: FieldDef, sub: string): boolean {
  if (f.onlyFor && !f.onlyFor.includes(sub)) return false;
  if (f.notFor && f.notFor.includes(sub)) return false;
  return true;
}

export function unitsFor(cat: CategoryDef, sub: string): string[] {
  const s = cat.subcategories.find((x) => x.slug === sub);
  return s?.units?.length ? s.units : cat.units;
}

// Which produce subcategory an existing crop name belongs to.
export function produceSubFor(cropName: string): string {
  const produce = DEFAULT_CATEGORIES.find((c) => c.slug === "produce")!;
  const n = String(cropName || "").toLowerCase().trim();
  // "Tomatoes" and "Potatoes" should match "Tomato" and "Potato".
  const stems = [n, n.replace(/es$/, ""), n.replace(/s$/, "")];
  for (const s of produce.subcategories) {
    if ((s.products || []).some((p) => {
      const pl = p.toLowerCase(), base = pl.split(" (")[0];
      return stems.includes(pl) || stems.includes(base) || stems.includes(base.replace(/s$/, ""));
    })) return s.slug;
  }
  return "other-produce";
}

const CLEAN_TEXT = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, max);

export class ListingInputError extends Error {}

// Checks a listing's category, unit and specs against its category record.
// Returns cleaned values (unknown spec keys dropped), or throws
// ListingInputError with a message the seller can read.
export function validateListingInput(
  cat: CategoryDef,
  input: { subcategorySlug?: string | null; quantityUnit: string; packSize?: number; minOrder?: number | null; specs?: Record<string, unknown> | null },
): { subcategorySlug: string; quantityUnit: string; packSize: number; minOrder: number | null; specs: Record<string, string | number> } {
  const sub = cat.subcategories.find((s) => s.slug === input.subcategorySlug);
  if (!sub) throw new ListingInputError(`Please choose what kind of ${cat.name.toLowerCase()} you're selling.`);

  const unit = CLEAN_TEXT(input.quantityUnit, 20).toLowerCase();
  const allowed = unitsFor(cat, sub.slug);
  if (!unit) throw new ListingInputError("Please choose a selling unit.");
  if (!allowed.includes(unit)) {
    if (!cat.customUnit) throw new ListingInputError(`Please choose one of these units: ${allowed.join(", ")}.`);
    if (!/^[a-z0-9][a-z0-9 .\-/()]{0,19}$/.test(unit)) throw new ListingInputError("That unit name isn't valid. Use letters and numbers only, e.g. \"sack\".");
  }

  const packSize = cat.packPricing ? Math.max(1, Math.round(Number(input.packSize) || 1)) : 1;
  let minOrder: number | null = null;
  if (cat.minOrder && input.minOrder != null && Number(input.minOrder) > 1) {
    minOrder = Math.round(Number(input.minOrder));
    if (!(minOrder > 1 && minOrder <= 1_000_000)) throw new ListingInputError("The minimum order isn't a valid number.");
  }

  const raw = input.specs || {};
  const specs: Record<string, string | number> = {};
  const applies = cat.fields.filter((f) => fieldApplies(f, sub.slug));
  for (const f of applies) {
    if (f.showIf) {
      const other = raw[f.showIf.key];
      if (!f.showIf.values.includes(String(other ?? ""))) continue;
    }
    const v = raw[f.key];
    const empty = v == null || String(v).trim() === "";
    if (empty) {
      if (f.required) throw new ListingInputError(`Please fill in "${f.label}".`);
      continue;
    }
    if (f.type === "number") {
      const n = Number(v);
      if (!Number.isFinite(n)) throw new ListingInputError(`"${f.label}" must be a number.`);
      if (f.min != null && n < f.min) throw new ListingInputError(`"${f.label}" must be at least ${f.min}.`);
      if (f.max != null && n > f.max) throw new ListingInputError(`"${f.label}" must be at most ${f.max}.`);
      specs[f.key] = n;
    } else if (f.type === "select") {
      const s = CLEAN_TEXT(v, 60);
      if (!(f.options || []).includes(s)) throw new ListingInputError(`Please choose a valid option for "${f.label}".`);
      specs[f.key] = s;
    } else if (f.type === "yesno") {
      const s = String(v).toLowerCase();
      if (s !== "yes" && s !== "no") throw new ListingInputError(`Please answer "${f.label}" with yes or no.`);
      specs[f.key] = s;
    } else if (f.type === "date") {
      const s = CLEAN_TEXT(v, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s))) throw new ListingInputError(`"${f.label}" isn't a valid date.`);
      specs[f.key] = s;
    } else {
      specs[f.key] = CLEAN_TEXT(v, f.type === "textarea" ? 500 : 80);
    }
  }
  return { subcategorySlug: sub.slug, quantityUnit: unit, packSize, minOrder, specs };
}

// Varieties nurseries in Kenya commonly raise, by plant. The Sell form
// shows them as one-tap choices once a seedling plant is picked (sellers
// can still type any other variety). Keyed by the plant name in lower
// case, without anything in brackets.
export const SEEDLING_VARIETIES: Record<string, string[]> = {
  tomato: ["Zara F1", "Nova F1", "Ansal F1", "Terminator F1"],
  cabbage: ["Gloria F1", "Proctor F1", "Kilimo F1", "Queen F1", "Victoria F1", "Faida", "Powerslam", "Red cabbage"],
  spinach: ["Fordhook", "Giant"],
  "sukuma wiki": ["Ahadi F1", "Spinner", "Tausi", "Top Bunch", "Thousand Headed", "Malkia F1 (curly kale)"],
  kale: ["Malkia F1 (curly kale)", "Thousand Headed", "Tausi"],
  capsicum: ["Calypso", "Superbell", "Superwonder", "Victory Red", "Victory Yellow", "Nyuki Yellow", "Nyuki Red"],
  peppers: ["Bird's Eye", "Red Thunder"],
  cauliflower: ["Bella"],
  broccoli: ["Titanic", "Harriet"],
  watermelon: ["Sukari"],
  cucumber: ["Ashley"],
  orange: ["Pixie", "Tangerine", "Washington"],
  avocado: ["Hass"],
  mango: ["Tommy", "Apple mango"],
  apple: ["Green apple", "Red apple"],
  "passion fruit": ["Purple passion", "Yellow passion", "Sweet granadilla"],
  pawpaw: ["Sharp F1", "Red Royale", "Vega F1", "Glory F1"],
};

// Bump when DEFAULT_CATEGORIES gains products, so categories already in
// the database receive them once (see mergeCatalogueAdditions).
export const CATALOGUE_VERSION = 2;
