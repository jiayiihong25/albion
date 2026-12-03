export type Roommate = {
  id: string;
  name: string;
  color: string;
  created_at: string;
};

export type DishTally = {
  id: string;
  roommate_id: string;
  note: string | null;
  created_at: string;
};

export type DishCompletion = {
  performed_on: string;
  roommate_id: string;
  created_at: string;
  photo_path: string | null;
  /** The housemate who split this day with the washer, if anyone. */
  partner_id: string | null;
};

export type DishSwap = {
  id: string;
  week_start: string;
  day_a: string;
  day_b: string;
  created_by: string;
  created_at: string;
};

export type BinKind = "garbage" | "compost";

export type BinRun = {
  id: string;
  bin: BinKind;
  run_on: string;
  roommate_id: string;
  photo_path: string;
  created_at: string;
};

export type GarbageCollectionDay = {
  collection_on: string;
  has_garbage: boolean;
  has_yard_waste: boolean;
  holiday_shifted: boolean;
};

export type GarbageDayCheckIn = {
  id: string;
  collection_on: string;
  roommate_id: string;
  photo_path: string | null;
  created_at: string;
};

export type FridgeLocation = "fridge" | "freezer" | "pantry" | "household";
export type FridgeZone = "shelf" | "door" | "crisper";
export type ExpirySource = "estimated" | "manual" | "none";

export type FridgeItem = {
  id: string;
  name: string;
  quantity: string | null;
  added_by: string | null;
  expires_at: string | null;
  notes: string | null;
  consumed_at: string | null;
  created_at: string;
  location: FridgeLocation;
  expiry_source: ExpirySource;
  icon: string | null;
  zone: FridgeZone | null;
  import_batch_id: string | null;
};

export type ShelfLifeDefault = {
  keyword: string;
  location: FridgeLocation;
  shelf_life_days: number | null;
  freezer_days: number | null;
  icon: string | null;
  zone: FridgeZone | null;
};
