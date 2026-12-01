export type TemplateCategory =
  | 'Clothing'
  | 'Toiletries'
  | 'Electronics'
  | 'Documents'
  | 'Medical'
  | 'Gear'
  | 'Food'
  | 'General';

export type TemplateItem = {
  id: string;
  title: string;
  category: TemplateCategory;
  scope: 'personal' | 'group';
};

export type ChecklistTemplatePack = {
  id: string;
  name: string;
  icon: string;
  description: string;
  items: TemplateItem[];
};

export const CHECKLIST_TEMPLATE_PACKS: ChecklistTemplatePack[] = [
  {
    id: 'beach',
    name: 'Beach & Coastal Vacation',
    icon: 'water-outline',
    description: 'Sandals, swimwear, sunscreen, portable speaker & beach essentials',
    items: [
      { id: 'b1', title: 'Swimming Costume / Trunks', category: 'Clothing', scope: 'personal' },
      { id: 'b2', title: 'Flip-Flops / Sandals / Water Shoes', category: 'Clothing', scope: 'personal' },
      { id: 'b3', title: 'Cap / Sun Hat', category: 'Clothing', scope: 'personal' },
      { id: 'b4', title: 'Cotton T-shirts & Shorts', category: 'Clothing', scope: 'personal' },
      { id: 'b5', title: 'Sunscreen Lotion (SPF 50+)', category: 'Toiletries', scope: 'personal' },
      { id: 'b6', title: 'Moisturizer / Body Lotion', category: 'Toiletries', scope: 'personal' },
      { id: 'b7', title: 'Lip Balm', category: 'Toiletries', scope: 'personal' },
      { id: 'b8', title: 'Waterproof Phone Pouch (for beach/water sports)', category: 'Electronics', scope: 'personal' },
      { id: 'b9', title: 'Power Bank & Charging Cables', category: 'Electronics', scope: 'personal' },
      { id: 'b10', title: 'Bluetooth Speaker (for beach music)', category: 'Electronics', scope: 'group' },
      { id: 'b11', title: 'Government Photo ID & Hotel Booking', category: 'Documents', scope: 'personal' },
      { id: 'b12', title: 'Sunglasses', category: 'Gear', scope: 'personal' },
      { id: 'b13', title: 'Beach Towel / Blanket for sand', category: 'Gear', scope: 'group' },
      { id: 'b14', title: 'Frisbee / Playing Cards', category: 'Gear', scope: 'group' },
      { id: 'b15', title: 'First Aid & Bandages', category: 'Medical', scope: 'group' },
      { id: 'b16', title: 'Electrolyte Packets / Hydration Powder', category: 'Medical', scope: 'personal' },
      { id: 'b17', title: 'Insect / Mosquito Repellent', category: 'Medical', scope: 'group' },
      { id: 'b18', title: 'Reusable Water Bottles', category: 'Food', scope: 'group' },
    ],
  },
  {
    id: 'mountain',
    name: 'Mountain & Trekking Trip',
    icon: 'trail-sign-outline',
    description: 'Thermals, winter jacket, trekking shoes, flask & trail gear',
    items: [
      { id: 'm1', title: 'Base Layers / Thermal Wear (Top & Bottom)', category: 'Clothing', scope: 'personal' },
      { id: 'm2', title: 'Warm Winter Jacket / Windbreaker', category: 'Clothing', scope: 'personal' },
      { id: 'm3', title: 'Trekking Shoes / Hiking Boots', category: 'Clothing', scope: 'personal' },
      { id: 'm4', title: 'Woolen Socks (3-4 pairs)', category: 'Clothing', scope: 'personal' },
      { id: 'm5', title: 'Warm Gloves & Knit Beanie', category: 'Clothing', scope: 'personal' },
      { id: 'm6', title: 'Cold Cream, Moisturizer & Lip Balm', category: 'Toiletries', scope: 'personal' },
      { id: 'm7', title: 'Wet Wipes & Tissue Roll', category: 'Toiletries', scope: 'personal' },
      { id: 'm8', title: 'Torch / Headlamp with extra batteries', category: 'Electronics', scope: 'personal' },
      { id: 'm9', title: 'High Capacity Power Bank (20,000 mAh)', category: 'Electronics', scope: 'personal' },
      { id: 'm10', title: 'Offline Maps downloaded', category: 'Electronics', scope: 'personal' },
      { id: 'm11', title: 'Government ID & Trail / Entry Permits', category: 'Documents', scope: 'personal' },
      { id: 'm12', title: 'Emergency Cash (cards/ATMs may not work)', category: 'Documents', scope: 'personal' },
      { id: 'm13', title: 'Rucksack / Backpack with Rain Cover', category: 'Gear', scope: 'personal' },
      { id: 'm14', title: 'Trekking Pole / Walking Stick', category: 'Gear', scope: 'personal' },
      { id: 'm15', title: 'Insulated Flask / Thermos', category: 'Gear', scope: 'personal' },
      { id: 'm16', title: 'Camping Tent & Floor Mat', category: 'Gear', scope: 'group' },
      { id: 'm17', title: 'Pain Relief, Fever & Altitude Meds', category: 'Medical', scope: 'group' },
      { id: 'm18', title: 'Muscle Relief Spray & Compression Bandage', category: 'Medical', scope: 'group' },
      { id: 'm19', title: 'Water Purification Drops / Tablets', category: 'Medical', scope: 'group' },
      { id: 'm20', title: 'Trail Mix, Dried Fruits & Energy Bars', category: 'Food', scope: 'personal' },
    ],
  },
  {
    id: 'roadtrip',
    name: 'Road Trip & Highway Drive',
    icon: 'car-outline',
    description: 'Toll pass, vehicle papers, car charger, neck pillow, tools & snacks',
    items: [
      { id: 'r1', title: 'Valid Driving License', category: 'Documents', scope: 'personal' },
      { id: 'r2', title: 'Vehicle Registration & Active Insurance', category: 'Documents', scope: 'group' },
      { id: 'r3', title: 'Toll Pass / Transponder Balance', category: 'Documents', scope: 'group' },
      { id: 'r4', title: 'Vehicle Inspection / Emissions Doc', category: 'Documents', scope: 'group' },
      { id: 'r5', title: 'Fast Car USB Charger (dual port)', category: 'Electronics', scope: 'group' },
      { id: 'r6', title: 'AUX Cable / Bluetooth Connector', category: 'Electronics', scope: 'group' },
      { id: 'r7', title: 'Mobile Holder for Dashboard Navigation', category: 'Electronics', scope: 'group' },
      { id: 'r8', title: 'Comfortable Driving Shoes / Sandals', category: 'Clothing', scope: 'personal' },
      { id: 'r9', title: 'Sunglasses for daytime glare', category: 'Gear', scope: 'personal' },
      { id: 'r10', title: 'Neck Pillow for highway naps', category: 'Gear', scope: 'personal' },
      { id: 'r11', title: 'Tyre Inflator & Air Pressure Gauge', category: 'Gear', scope: 'group' },
      { id: 'r12', title: 'Tyre Puncture Repair Kit', category: 'Gear', scope: 'group' },
      { id: 'r13', title: 'Jumper Cables & Tool Kit', category: 'Gear', scope: 'group' },
      { id: 'r14', title: 'Microfiber Cloth & Trash Bags', category: 'Gear', scope: 'group' },
      { id: 'r15', title: 'Motion Sickness Tablets', category: 'Medical', scope: 'group' },
      { id: 'r16', title: 'Water Bottles & Cold Drinks Cooler', category: 'Food', scope: 'group' },
      { id: 'r17', title: 'Chips, Crackers, Nuts & Mints', category: 'Food', scope: 'group' },
    ],
  },
  {
    id: 'weekend',
    name: 'Weekend Getaway & City Break',
    icon: 'bag-handle-outline',
    description: 'Casual wear, chargers, speaker, basic medicines & travel essentials',
    items: [
      { id: 'w1', title: '2-3 Sets of Casual Clothes', category: 'Clothing', scope: 'personal' },
      { id: 'w2', title: '1 Nice Dinner / Evening Outfit', category: 'Clothing', scope: 'personal' },
      { id: 'w3', title: 'Comfortable Walking Sneakers / Shoes', category: 'Clothing', scope: 'personal' },
      { id: 'w4', title: 'Toothbrush, Toothpaste & Dental Floss', category: 'Toiletries', scope: 'personal' },
      { id: 'w5', title: 'Travel Shampoo, Soap & Deodorant', category: 'Toiletries', scope: 'personal' },
      { id: 'w6', title: 'Comb, Face Wash & Moisturizer', category: 'Toiletries', scope: 'personal' },
      { id: 'w7', title: 'Phone & Smartwatch Chargers', category: 'Electronics', scope: 'personal' },
      { id: 'w8', title: 'Earphones / Headphones', category: 'Electronics', scope: 'personal' },
      { id: 'w9', title: 'Government Photo ID', category: 'Documents', scope: 'personal' },
      { id: 'w10', title: 'Compact Umbrella', category: 'Gear', scope: 'personal' },
      { id: 'w11', title: 'Daypack / Sling Bag', category: 'Gear', scope: 'personal' },
      { id: 'w12', title: 'Basic Medicines (Pain Relief, Antacid, Bandages)', category: 'Medical', scope: 'personal' },
      { id: 'w13', title: 'Hotel / Stay Booking Confirmation', category: 'Documents', scope: 'group' },
      { id: 'w14', title: 'Portable Bluetooth Speaker', category: 'Electronics', scope: 'group' },
      { id: 'w15', title: 'Playing Cards / Board Games', category: 'Gear', scope: 'group' },
    ],
  },
  {
    id: 'international',
    name: 'International Travel Essentials',
    icon: 'airplane-outline',
    description: 'Passport, multi-currency card, universal adapter, flight passes & locks',
    items: [
      { id: 'i1', title: 'Original Passport (valid for 6+ months)', category: 'Documents', scope: 'personal' },
      { id: 'i2', title: 'Visa / eVisa Confirmation', category: 'Documents', scope: 'personal' },
      { id: 'i3', title: 'International Travel Insurance Copy', category: 'Documents', scope: 'personal' },
      { id: 'i4', title: 'Multi-Currency Card + Local Cash', category: 'Documents', scope: 'personal' },
      { id: 'i5', title: 'Flight Tickets & Boarding Passes', category: 'Documents', scope: 'personal' },
      { id: 'i6', title: 'Universal World Travel Adapter (multi-pin)', category: 'Electronics', scope: 'personal' },
      { id: 'i7', title: 'International Roaming / eSIM Setup', category: 'Electronics', scope: 'personal' },
      { id: 'i8', title: 'Power Bank (Cabin baggage approved <100Wh)', category: 'Electronics', scope: 'personal' },
      { id: 'i9', title: 'Noise-canceling Earphones', category: 'Electronics', scope: 'personal' },
      { id: 'i10', title: 'Light Warm Jacket for Flights', category: 'Clothing', scope: 'personal' },
      { id: 'i11', title: 'Comfortable Flight Loungewear & Shoes', category: 'Clothing', scope: 'personal' },
      { id: 'i12', title: 'TSA Luggage Locks & Bag Tags', category: 'Gear', scope: 'personal' },
      { id: 'i13', title: 'Passport Holder / Travel Pouch', category: 'Gear', scope: 'personal' },
      { id: 'i14', title: 'Portable Luggage Weighing Scale', category: 'Gear', scope: 'group' },
      { id: 'i15', title: 'Doctor Prescription for Personal Medicines', category: 'Medical', scope: 'personal' },
      { id: 'i16', title: 'Jetlag / Sleep Support Tablets', category: 'Medical', scope: 'personal' },
    ],
  },
  {
    id: 'office',
    name: 'Office & Team Offsite',
    icon: 'briefcase-outline',
    description: 'Laptop gear, presentation cables, team supplies & reimbursement docs',
    items: [
      { id: 'o1', title: 'Company Laptop & Power Adapter', category: 'Electronics', scope: 'personal' },
      { id: 'o2', title: 'Work Badge / Employee ID', category: 'Documents', scope: 'personal' },
      { id: 'o3', title: 'Business Attire & Casual Evening Wear', category: 'Clothing', scope: 'personal' },
      { id: 'o4', title: 'USB-C Hub / HDMI Presentation Adapter', category: 'Electronics', scope: 'group' },
      { id: 'o5', title: 'Extension Cord / Multi-Outlet Power Strip', category: 'Electronics', scope: 'group' },
      { id: 'o6', title: 'Notebooks, Pens & Whiteboard Markers', category: 'Gear', scope: 'group' },
      { id: 'o7', title: 'Expense Receipt Envelope / Tax Info', category: 'Documents', scope: 'group' },
      { id: 'o8', title: 'Team Coffee / Snack Box', category: 'Food', scope: 'group' },
      { id: 'o9', title: 'Noise-Canceling Headset for Calls', category: 'Electronics', scope: 'personal' },
      { id: 'o10', title: 'Portable First Aid Kit', category: 'Medical', scope: 'group' },
    ],
  },
  {
    id: 'home',
    name: 'Shared Household & Move-in',
    icon: 'home-outline',
    description: 'Utilities setup, pantry staples, cleaning supplies & shared furniture',
    items: [
      { id: 'h1', title: 'Lease Agreement & Landlord Contacts', category: 'Documents', scope: 'group' },
      { id: 'h2', title: 'Wi-Fi Router & Utility Account Setup', category: 'Electronics', scope: 'group' },
      { id: 'h3', title: 'Trash Bags, Sponges & Dish Soap', category: 'General', scope: 'group' },
      { id: 'h4', title: 'Broom, Mop & All-Purpose Cleaner', category: 'Gear', scope: 'group' },
      { id: 'h5', title: 'Cooking Oil, Salt, Spices & Coffee/Tea', category: 'Food', scope: 'group' },
      { id: 'h6', title: 'Basic Cookware, Plates & Cutlery', category: 'Food', scope: 'group' },
      { id: 'h7', title: 'Paper Towels, Toilet Paper & Hand Wash', category: 'Toiletries', scope: 'group' },
      { id: 'h8', title: 'Home First Aid Box & Flashlight', category: 'Medical', scope: 'group' },
      { id: 'h9', title: 'Spare Door Keys Copy', category: 'Documents', scope: 'personal' },
      { id: 'h10', title: 'Personal Bedding, Pillows & Towels', category: 'Clothing', scope: 'personal' },
    ],
  },
  {
    id: 'event',
    name: 'Group Event & Celebration',
    icon: 'sparkles-outline',
    description: 'Invites, decor, drinks, cooler, music gear & cleanup checklist',
    items: [
      { id: 'e1', title: 'Venue Booking / Permit Confirmation', category: 'Documents', scope: 'group' },
      { id: 'e2', title: 'Guest List & Entry Passes', category: 'Documents', scope: 'group' },
      { id: 'e3', title: 'Bluetooth Speaker & Charging Cable', category: 'Electronics', scope: 'group' },
      { id: 'e4', title: 'Cups, Plates, Napkins & Servingware', category: 'Food', scope: 'group' },
      { id: 'e5', title: 'Ice Box / Cooler, Drinks & Mixers', category: 'Food', scope: 'group' },
      { id: 'e6', title: 'Appetizers, Snacks & Dessert Order', category: 'Food', scope: 'group' },
      { id: 'e7', title: 'Decorations, Banners & Tablecloth', category: 'General', scope: 'group' },
      { id: 'e8', title: 'Trash Bags & Paper Towels for Cleanup', category: 'General', scope: 'group' },
      { id: 'e9', title: 'Camera / Tripod for Group Photos', category: 'Electronics', scope: 'personal' },
      { id: 'e10', title: 'Outfit & Comfort Shoes', category: 'Clothing', scope: 'personal' },
    ],
  },
];

export function getDefaultTemplatePackId(groupType?: string | null): string {
  switch ((groupType || '').trim()) {
    case 'Office':
      return 'office';
    case 'Home':
      return 'home';
    case 'Friends':
      return 'weekend';
    case 'Other':
      return 'event';
    case 'Trip':
    default:
      return 'beach';
  }
}

export const CATEGORY_ICONS: Record<string, string> = {
  Clothing: 'shirt-outline',
  Toiletries: 'sparkles-outline',
  Electronics: 'hardware-chip-outline',
  Documents: 'card-outline',
  Medical: 'medkit-outline',
  Gear: 'briefcase-outline',
  Food: 'fast-food-outline',
  General: 'checkbox-outline',
};

export const CATEGORY_COLORS: Record<string, string> = {
  Clothing: '#00E5FF',
  Toiletries: '#EC4899',
  Electronics: '#A855F7',
  Documents: '#F59E0B',
  Medical: '#EF4444',
  Gear: '#10B981',
  Food: '#F97316',
  General: '#64748B',
};
