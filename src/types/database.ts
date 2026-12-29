// ============================================================================
// VEBOSSO EMS — TypeScript Database Types
// ============================================================================

export type UserRole = 'owner' | 'manager' | 'member';

export type WorkLogStatus = 'pending_approval' | 'working' | 'pending_checkout' | 'done' | 'rejected';

/** 'review' = finished by the assignee, waiting for the person who gave it to approve or reject. */
export type TaskStatus = 'pending' | 'in_progress' | 'review' | 'done';

export type LeaveStatus = 'pending' | 'approved' | 'rejected';

export type AnnouncementTarget = 'all' | 'manager' | 'member';

// ============================================================================
// Table Row Types
// ============================================================================

export interface Profile {
  id: string;
  full_name: string;
  employee_id: string;
  role: UserRole;
  department: string | null;
  manager_id: string | null;
  avatar_url: string | null;
  is_active: boolean;
  expo_push_token: string | null;
  must_change_password: boolean;
  /** Get the 11:30 AM check-in reminder on Sundays too (default on). */
  sunday_checkin_reminder?: boolean;
  created_at: string;
  updated_at: string;
  created_by: string | null;
}

export interface CheckInPhotoMeta {
  /** Storage path in the `checkouts` bucket. */
  path: string;
  /** ISO timestamp when the photo was taken on the device. */
  taken_at: string;
  latitude: number | null;
  longitude: number | null;
  accuracy: number | null;
  mocked?: boolean;
  address: string | null;
  from_camera: boolean;
}

export interface WorkLog {
  id: string;
  user_id: string;
  date: string;
  check_in_time: string | null;
  check_in_plan: string | null;
  check_in_approved: boolean;
  check_in_approved_by: string | null;
  check_in_approved_at: string | null;
  check_out_time: string | null;
  day_report: string | null;
  check_out_approved: boolean;
  check_out_approved_by: string | null;
  status: WorkLogStatus;
  rejection_reason: string | null;
  total_hours: number | null;
  check_in_photos: string[] | null;
  check_in_photo_meta?: CheckInPhotoMeta[] | null;
  check_out_photos: string[] | null;
  created_at: string;
  updated_at: string;
}

/** One step in a day's attendance log (075): sent, sent back, sent again. */
export type WorkLogEventKind =
  | 'check_in'
  | 'plan_updated'
  | 'check_in_sent_back'
  | 'check_out'
  | 'check_out_sent_back';

export interface WorkLogEvent {
  id: string;
  /** Tie-breaker for events recorded in the same instant. */
  seq: number;
  work_log_id: string;
  kind: WorkLogEventKind;
  /** The plan, the day report or the reason, depending on `kind`. */
  body: string | null;
  actor_id: string | null;
  /** Filled in by the database: members cannot read other people's profiles. */
  actor_name: string | null;
  occurred_at: string;
}

export interface LocationPing {
  id: string;
  user_id: string;
  work_log_id: string | null;
  date: string;
  recorded_at: string;
  latitude: number;
  longitude: number;
  accuracy: number | null;
  altitude: number | null;
  speed: number | null;
  heading: number | null;
  battery_level: number | null;
  is_moving: boolean | null;
  created_at: string;
}

/** A camera photo with where the phone was, as proof of a visit (088). */
export interface VisitPhoto {
  id: string;
  user_id: string;
  /** India date of taken_at. */
  date: string;
  /** Server time the photo was saved. */
  taken_at: string;
  /** The phone's clock at the photo, to spot a changed phone time. */
  captured_at: string | null;
  latitude: number;
  longitude: number;
  accuracy: number | null;
  /** Android reported a fake-GPS app. */
  mocked: boolean;
  address: string | null;
  photo: CloudImage;
  /** The meeting remark; locked 2 hours after the photo. */
  remark: string | null;
  remark_at: string | null;
  created_at: string;
}

/** Newest fix per member, maintained by trigger from location_pings. */
export interface MemberLocation {
  user_id: string;
  latitude: number;
  longitude: number;
  accuracy: number | null;
  speed: number | null;
  heading: number | null;
  battery_level: number | null;
  is_moving: boolean | null;
  recorded_at: string;
  /** False once the member checked out — the marker is a last-seen position. */
  is_tracking: boolean;
  updated_at: string;
}

export interface BackfillPermission {
  id: string;
  user_id: string;
  date: string;
  allowed_by: string;
  created_at: string;
  is_used: boolean;
}

export interface Task {
  id: string;
  assigned_to: string;
  assigned_by: string;
  work_log_id: string | null;
  title: string;
  description: string | null;
  status: TaskStatus;
  due_date: string | null;
  completion_note: string | null;
  completed_at: string | null;
  /** Optional voice note from whoever gave the task (voice-notes bucket). */
  voice_path?: string | null;
  voice_ms?: number | null;
  /** Why the last attempt was rejected; the task is back to pending until redone. */
  rejection_reason?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  /** Added by the employee for themselves (072); the owner / their manager reviews it. */
  self_added?: boolean;
  /** The owner has looked at this self-added task (073); it leaves their inbox. */
  owner_seen?: boolean;
  created_at: string;
  updated_at: string;
}

/** A comment on a task (072), newest last. */
export interface TaskComment {
  id: string;
  task_id: string;
  author_id: string;
  body: string;
  created_at: string;
  author?: { full_name: string; avatar_url: string | null; role: UserRole } | null;
}

export interface Announcement {
  id: string;
  created_by: string;
  title: string;
  body: string;
  target_role: AnnouncementTarget | null;
  target_user_id: string | null;
  /** Filled in by the database on insert (members can't read others' profiles). */
  author_name?: string | null;
  author_role?: UserRole | null;
  created_at: string;
}

export interface LeaveRequest {
  id: string;
  user_id: string;
  /** First day of the leave. */
  date: string;
  /** Last day (055); null = just `date`. */
  end_date?: string | null;
  reason: string;
  status: LeaveStatus;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export interface Session {
  id: string;
  user_id: string;
  supabase_session_token: string | null;
  device_info: string | null;
  last_active: string;
  is_active: boolean;
  created_at: string;
}

export interface AppSetting {
  key: string;
  value: string;
  updated_at: string;
  updated_by: string | null;
}

export type DocumentStatus = 'pending' | 'approved' | 'rejected';

export interface EmployeeDocument {
  id: string;
  user_id: string;
  name: string;
  /** Path inside the private `documents` bucket, "<user_id>/<file>". */
  file_path: string;
  mime_type: string | null;
  uploaded_by: string | null;
  /** Set by the database: owner uploads start approved, others pending. */
  status: DocumentStatus;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  /** Personal documents, or work files attached at check-in / check-out (059). */
  category: DocumentCategory;
  work_log_id: string | null;
  work_phase: 'check_in' | 'check_out' | null;
  /** The folder a work document is filed in (060); null = no folder. */
  folder_id: string | null;
}

export type DocumentCategory = 'personal' | 'work';

/** A folder for one person's work documents (060). One level only. */
export interface DocumentFolder {
  id: string;
  user_id: string;
  name: string;
  created_by: string | null;
  created_at: string;
}

/** A PDF / Word file picked in the check-in or check-out form. */
export interface WorkFile {
  uri: string;
  name: string;
  mimeType?: string | null;
}

export type SalaryStatus = 'requested' | 'paid' | 'received';

export interface SalaryRequest {
  id: string;
  user_id: string;
  /** First day of the month the salary is for, "yyyy-MM-01". */
  month: string;
  status: SalaryStatus;
  requested_at: string | null;
  paid_at: string | null;
  paid_by: string | null;
  received_at: string | null;
  /** Rupees paid for this month, set by the owner when marking it paid. */
  amount: number | string | null;
  /** The day the owner says it will be paid, "yyyy-MM-dd" (041). */
  expected_on?: string | null;
  created_at: string;
  updated_at: string;
}

/** The person's monthly salary, set by the owner. */
/** One person in an employee's family (employee_details.family). */
export interface FamilyMember {
  name?: string;
  relation?: string;
  phone?: string;
  occupation?: string;
}

/** Filled in once by the person, then owner-only (migration 045). */
export interface EmployeeDetails {
  user_id: string;
  date_of_birth: string | null;
  gender: string | null;
  blood_group: string | null;
  marital_status: string | null;
  phone: string | null;
  alt_phone: string | null;
  personal_email: string | null;
  current_address: string | null;
  permanent_address: string | null;
  emergency_name: string | null;
  emergency_relation: string | null;
  emergency_phone: string | null;
  family: FamilyMember[];
  joining_date: string | null;
  /** "HH:mm" */
  work_start: string | null;
  /** "HH:mm" */
  work_end: string | null;
  /** e.g. ['Sun'] */
  weekly_off: string[];
  qualification: string | null;
  experience: string | null;
  submitted_at: string;
  updated_by: string | null;
  updated_at: string;
  /** The person asked to edit again (049); null = no request open. */
  edit_requested_at?: string | null;
  /** The owner approved: the person can edit once more (049). */
  edit_unlocked?: boolean;
}

export type EmployeeDetailsInput = Omit<
  EmployeeDetails,
  'user_id' | 'submitted_at' | 'updated_by' | 'updated_at' | 'edit_requested_at' | 'edit_unlocked'
>;

export interface SalarySetting {
  user_id: string;
  monthly_amount: number | string;
  updated_by: string | null;
  updated_at: string;
}

/** One message in the owner ↔ person chat. member_id is the non-owner side. */
export interface ChatMessage {
  id: string;
  member_id: string;
  sender_id: string | null;
  /** Text; null for a voice-only message. */
  body: string | null;
  /** Voice note (voice-notes bucket), with its length. */
  audio_path?: string | null;
  audio_ms?: number | null;
  created_at: string;
  /** When the other side read it. */
  read_at: string | null;
}

export interface Department {
  id: string;
  name: string;
  created_at: string;
}

export interface DepartmentMember {
  user_id: string;
  department_id: string;
  added_at: string;
}

export interface BossMessage {
  id: string;
  sender_id: string;
  body: string;
  status: 'open' | 'done';
  done_at: string | null;
  created_at: string;
}

export interface BossMessageWithSender extends BossMessage {
  sender: Pick<Profile, 'full_name' | 'employee_id' | 'role'>;
}

export interface Venue {
  company: BillBrand;
  id: string;
  /** The day the venue was met, "yyyy-MM-dd". */
  met_on: string;
  venue_name: string;
  location: string | null;
  /** Everyone met at the venue (040). The contact_* fields below mirror the first one. */
  contacts: VenueContact[];
  /** The first person met — kept in step with contacts[0] by the database. */
  contact_role: string | null;
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  /** The city it is in (venue_cities); null = not set. */
  city_id: string | null;
  /** The brand it belongs to (venue_brands, 074); null = not set. */
  brand_id: string | null;
  /** Given permission and working with VEBOSSO. Anyone marks; only the owner unmarks. */
  in_business: boolean;
  in_business_by_name: string | null;
  in_business_at: string | null;
  /** Pictures from the venue, in Cloudinary (065). */
  photos?: CloudImage[];
  /** The permission message / email the venue sent, pasted in (065). */
  business_proof?: string | null;
  /** Screenshots of that permission (065). */
  business_proof_images?: CloudImage[];
  added_by: string | null;
  /** Filled in by the database from added_by. */
  added_by_name: string | null;
  created_at: string;
  updated_at: string;
}

/** A banquet hall that Navgrah leads come from (042). */
export interface LeadBanquet {
  id: string;
  name: string;
  created_by: string | null;
  created_at: string;
}

/** "Not picked", "Interested"… one shared list (078). */
export interface LeadLabel {
  id: string;
  name: string;
  created_by: string | null;
  created_at: string;
}

/** A Navgrah lead: someone with a function coming up at a banquet (042). */
export interface Lead {
  id: string;
  banquet_id: string | null;
  /** Date of function, "yyyy-MM-dd". */
  dof: string | null;
  name: string | null;
  /** Function type: wedding, engagement, cocktail… */
  function: string | null;
  contact: string | null;
  remarks: string | null;
  created_by: string | null;
  /** Who added it, filled in by the database (047). */
  created_by_name?: string | null;
  /** First time anyone called, WhatsApped, saved or edited it (050); null = new. */
  touched_at?: string | null;
  /** Its label (078); null = none. */
  label_id?: string | null;
  /** A voice note with the remarks (054), in the voice-notes bucket. */
  remarks_voice_path?: string | null;
  remarks_voice_ms?: number | null;
  created_at: string;
  updated_at: string;
}

export type LeadInput = Pick<Lead, 'banquet_id' | 'dof' | 'name' | 'function' | 'contact' | 'remarks'>;

/** One person met at a venue. */
export interface VenueContact {
  role?: string | null;
  name?: string | null;
  phone?: string | null;
  email?: string | null;
}

export type VenueInput = Pick<Venue, 'met_on' | 'venue_name' | 'location' | 'contacts' | 'city_id' | 'brand_id'>;

/** A city venues are grouped under. Anyone with Venues access can add one. */
export interface VenueCity {
  company: BillBrand;
  id: string;
  name: string;
  created_by: string | null;
  created_at: string;
}

/** A brand (a hotel chain) whose venues are grouped together (074). Same rules as a city. */
export type VenueBrand = VenueCity;

export type ExpenseStatus = 'submitted' | 'paid' | 'received';

export interface ExpenseClaim {
  id: string;
  user_id: string;
  /** "yyyy-MM-dd" */
  spent_on: string;
  /** Optional when there are receipt photos. */
  description: string | null;
  /** Rupees; required. Comes back from Postgres NUMERIC as a string or number. */
  amount: number | string;
  /** Paths in the private `expenses` bucket. */
  photos: string[];
  status: ExpenseStatus;
  /** The day the owner says it will be paid, "yyyy-MM-dd" (041). */
  expected_on?: string | null;
  paid_at: string | null;
  paid_by: string | null;
  received_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Account {
  id: string;
  name: string;
  note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type TxnKind = 'credit' | 'debit';

export interface AccountTransaction {
  id: string;
  account_id: string;
  /** "yyyy-MM-dd" */
  txn_date: string;
  kind: TxnKind;
  /** Postgres NUMERIC — may arrive as a string. */
  amount: number | string;
  particular: string | null;
  /** "Salary", "Rent"… for filtering (076). Null when not set. */
  category?: string | null;
  /** Optional receipt photos — paths in the private `account-receipts` bucket. */
  receipts: string[];
  /** Optional voice note (084) — path in the private `voice-notes` bucket. */
  voice_path?: string | null;
  voice_ms?: number | null;
  created_at: string;
  updated_at: string;
}

/** From the account_summaries() RPC. Balance = credit − debit. */
export interface AccountSummary {
  account_id: string;
  period_credit: number | string;
  period_debit: number | string;
  total_credit: number | string;
  total_debit: number | string;
  entry_count: number;
  last_txn_date: string | null;
}

/** 'package': a fixed package (077) — like a client bill, never completed or moved. */
export type BillKind = 'estimate' | 'client' | 'package';
export type BillBrand = 'vebosso' | 'navgrah';
export type BillStatus = 'draft' | 'pending' | 'completed' | 'trash';

/** A service provided — description only; bills carry one total. */
export interface BillItem {
  description: string;
}

/** One video on a bill; the file lives in Cloudinary. */
/** A picture kept in Cloudinary (venue photos and permission screenshots, 065). */
export interface CloudImage {
  url: string;
  public_id: string;
  width: number | null;
  height: number | null;
  /** Size in bytes. */
  bytes: number | null;
  added_at: string;
  added_by_name: string | null;
}

export interface BillVideo {
  url: string;
  public_id: string;
  name: string;
  /** Size in bytes. */
  bytes: number | null;
  /** Length in seconds. */
  duration: number | null;
}

/** A PDF attached to a bill (070), in the 'bills' storage bucket. */
export interface BillPdf {
  path: string;
  /** The file's own name, as picked. */
  name: string;
}

export interface Bill {
  id: string;
  kind: BillKind;
  /** Which brand the bill is made for — its logo, colours and details. */
  brand: BillBrand;
  status: BillStatus;
  prev_status: BillStatus | null;
  /** E-0001 / B-0001 — assigned by the database on first save. */
  number: string | null;
  /** The E- number a client bill was converted from. */
  estimate_number: string | null;
  prepared_by: string | null;
  client_name: string | null;
  venue: string | null;
  /** "yyyy-MM-dd" */
  function_date: string | null;
  guests: string | null;
  hall_floor: string | null;
  event_type: string | null;
  timing: string | null;
  phone: string | null;
  alt_phone: string | null;
  address: string | null;
  items: BillItem[];
  total: number | string | null;
  advance: number | string | null;
  balance: number | string | null;
  terms: string | null;
  images: string[];
  /** What each photo shows, by the photo's path (071); printed under it on the PDF. */
  image_captions: Record<string, string>;
  /** Cloudinary videos attached to the bill (058). */
  videos: BillVideo[];
  /** Added after the bill's own pages when shared from the phone. */
  pdfs: BillPdf[];
  created_by: string | null;
  created_at: string;
  updated_at: string;
  /** Set when a saved bill is changed again; the PDF shows it as revised. */
  edited_at: string | null;
  /** Printed mark (079): null = not printed yet. */
  printed_at?: string | null;
  printed_by_name?: string | null;
  /** Last time it was printed; kept when a change took the mark off. */
  last_printed_at?: string | null;
}

/** One line of a bill's history (038): who changed it, when, and what. */
export interface BillEdit {
  id: string;
  bill_id: string;
  bill_number: string | null;
  action: 'created' | 'edited';
  edited_by: string | null;
  edited_by_name: string | null;
  edited_at: string;
  changes: { field: string; from: unknown; to: unknown }[];
}

/** Everything the bill form edits. */
export type BillFields = Pick<
  Bill,
  | 'kind'
  | 'brand'
  | 'prepared_by'
  | 'client_name'
  | 'venue'
  | 'function_date'
  | 'guests'
  | 'hall_floor'
  | 'event_type'
  | 'timing'
  | 'phone'
  | 'alt_phone'
  | 'address'
  | 'items'
  | 'total'
  | 'advance'
  | 'balance'
  | 'terms'
  | 'images'
  | 'image_captions'
  | 'videos'
  | 'pdfs'
>;

export interface BillSettings {
  id: number;
  business_name: string;
  tagline: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  default_terms: string | null;
  updated_at: string;
}

export interface DbNotification {
  id: string;
  user_id: string;
  title: string;
  body: string;
  data: Record<string, unknown> | null;
  read: boolean;
  created_at: string;
}


// ============================================================================
// Insert Types (fields the client sends on create)
// ============================================================================

export interface WorkLogInsert {
  user_id: string;
  date?: string;
  check_in_time: string;
  check_in_plan: string;
  status?: WorkLogStatus;
}

export interface TaskInsert {
  assigned_to: string;
  assigned_by: string;
  work_log_id?: string | null;
  title: string;
  description?: string | null;
  status?: TaskStatus;
  due_date?: string | null;
  voice_path?: string | null;
  voice_ms?: number | null;
  self_added?: boolean;
}

export interface AnnouncementInsert {
  created_by: string;
  title: string;
  body: string;
  target_role?: AnnouncementTarget | null;
  target_user_id?: string | null;
}

export interface LeaveRequestInsert {
  user_id: string;
  date: string;
  reason: string;
}

// ============================================================================
// Update Types (partial updates)
// ============================================================================

export interface WorkLogUpdate {
  check_in_approved?: boolean;
  check_in_approved_by?: string;
  check_in_approved_at?: string;
  check_out_time?: string;
  day_report?: string;
  check_out_approved?: boolean;
  check_out_approved_by?: string;
  status?: WorkLogStatus;
  rejection_reason?: string;
  total_hours?: number;
  check_in_photos?: string[];
  check_in_photo_meta?: CheckInPhotoMeta[];
  check_out_photos?: string[];
}

export interface TaskUpdate {
  title?: string;
  description?: string | null;
  status?: TaskStatus;
  due_date?: string | null;
  assigned_to?: string;
  completion_note?: string | null;
  completed_at?: string | null;
  rejection_reason?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
}

// ============================================================================
// Joined / Enriched Types (for UI display)
// ============================================================================

export interface MemberLocationWithProfile extends MemberLocation {
  profiles: Pick<Profile, 'full_name' | 'employee_id' | 'role' | 'department'>;
}

export interface WorkLogWithProfile extends WorkLog {
  profiles: Pick<Profile, 'full_name' | 'employee_id' | 'avatar_url' | 'department' | 'role'>;
}

export interface TaskWithProfiles extends Task {
  assigned_to_profile: Pick<Profile, 'full_name' | 'employee_id'>;
  assigned_by_profile: Pick<Profile, 'full_name' | 'employee_id'>;
}

export interface AnnouncementWithCreator extends Announcement {
  creator: Pick<Profile, 'full_name' | 'role'>;
}

export interface LeaveRequestWithProfile extends LeaveRequest {
  profiles: Pick<Profile, 'full_name' | 'employee_id' | 'department' | 'role'>;
}

export interface SessionWithProfile extends Session {
  profiles: Pick<Profile, 'full_name' | 'employee_id'>;
}

/** A group of godown stock — Flower, Machines… (080). Owner only. */
export interface ProductionCategory {
  id: string;
  name: string;
  /** The folder it sits in (087); null = top level. Missing before 087. */
  parent_id?: string | null;
  created_by: string | null;
  created_at: string;
}

/** One SKU in the godown (080): a photo, a name and the stock. */
export interface ProductionItem {
  id: string;
  category_id: string;
  name: string;
  /** Not used by the app (only a name is asked for). */
  description: string | null;
  stock: number;
  photo: CloudImage | null;
  /** One video (082); missing before 082 is run. */
  video?: BillVideo | null;
  /** How the stock is counted (084); missing before 084 = pieces. */
  unit?: StockUnit;
  /** Voice note (084) — path in the private `voice-notes` bucket. */
  voice_path?: string | null;
  voice_ms?: number | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** How a stock item is counted (084). */
export type StockUnit = 'pcs' | 'kg' | 'packet';

/** draft: only the owner sees it · shared: sent to its people · done: they marked it sent. */
export type ProductionOrderStatus = 'draft' | 'shared' | 'done';

/** An order for an event (081): a bill's details (no prices, only the balance) and what goes. */
export interface ProductionOrder {
  id: string;
  status: ProductionOrderStatus;
  bill_id: string | null;
  bill_number: string | null;
  client_name: string | null;
  venue: string | null;
  /** "yyyy-MM-dd" */
  function_date: string | null;
  event_type: string | null;
  timing: string | null;
  hall_floor: string | null;
  guests: string | null;
  phone: string | null;
  alt_phone: string | null;
  address: string | null;
  /** The bill's lines, as text. */
  bill_items: string[];
  /** Still to collect from the client. */
  balance: number | string | null;
  shared_at: string | null;
  done_at: string | null;
  done_by_name: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** stock: from Production · extra: the owner's free text · added: added by the people it went to. */
export type ProductionLineSource = 'stock' | 'extra' | 'added';

/** One thing that goes with an order (081). */
export interface ProductionOrderLine {
  id: string;
  order_id: string;
  source: ProductionLineSource;
  item_id: string | null;
  name: string;
  photo: CloudImage | null;
  qty: number | null;
  /** Copied from the stock item (084). */
  unit?: StockUnit | null;
  /** The owner's instruction. */
  note: string | null;
  checked: boolean;
  checked_by_name: string | null;
  checked_at: string | null;
  /** The other side's note ("only 50 here"). */
  reply: string | null;
  added_by: string | null;
  added_by_name: string | null;
  created_at: string;
}

// ============================================================================
// Supabase Database Type (for createClient<Database>)
// ============================================================================

export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: Profile;
        Insert: Omit<Profile, 'created_at' | 'updated_at'>;
        Update: Partial<Omit<Profile, 'id' | 'created_at' | 'updated_at'>>;
      };
      work_logs: {
        Row: WorkLog;
        Insert: WorkLogInsert;
        Update: WorkLogUpdate;
      };
      tasks: {
        Row: Task;
        Insert: TaskInsert;
        Update: TaskUpdate;
      };
      announcements: {
        Row: Announcement;
        Insert: AnnouncementInsert;
        Update: Partial<AnnouncementInsert>;
      };
      leave_requests: {
        Row: LeaveRequest;
        Insert: LeaveRequestInsert;
        Update: Partial<LeaveRequest>;
      };
      login_devices: {
        Row: { id: string; user_id: string; live_id: string | null; device_name: string };
        Insert: never;
        Update: never;
      };
      sessions: {
        Row: Session;
        Insert: Omit<Session, 'id' | 'created_at'>;
        Update: Partial<Omit<Session, 'id' | 'created_at'>>;
      };
      app_settings: {
        Row: AppSetting;
        Insert: Omit<AppSetting, 'updated_at'>;
        Update: Partial<Omit<AppSetting, 'key'>>;
      };
      notifications: {
        Row: DbNotification;
        Insert: Omit<DbNotification, 'id' | 'created_at'>;
        Update: Partial<Omit<DbNotification, 'id' | 'user_id' | 'created_at'>>;
      };
    };
  };
}
