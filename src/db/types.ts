/**
 * Types TypeScript des tables communes (miroir des migrations SQL).
 * Les tables propres à un module sont typées dans le dossier du module.
 */
import type { PlanId } from "../config/plans";

/** Plages horaires par jour : {"mon": [["09:00","12:00"],["14:00","19:00"]], "sun": []} */
export type DayKey = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
export type OpeningHours = Partial<Record<DayKey, [string, string][]>>;

export interface Business {
  id: string;
  name: string;
  sector: string;
  features: string[];
  phone_number_id: string;
  display_phone: string | null;
  wa_access_token_enc: string | null;
  timezone: string;
  opening_hours: OpeningHours;
  closed_dates: string[];
  bot_tone: string;
  faq: string;
  address: string;
  manager_phone: string;
  plan: PlanId;
  status: "active" | "suspended";
  data_retention_days: number;
  settings: Record<string, any>;
  created_at: string;
  updated_at: string;
}

export interface Customer {
  id: string;
  business_id: string;
  phone: string;
  name: string | null;
  language: string | null;
  notice_sent_at: string | null;
  last_seen_at: string;
  created_at: string;
}

export interface StoredMessage {
  role: "user" | "assistant";
  text: string;
  at: string;
}

export interface Conversation {
  id: string;
  business_id: string;
  customer_id: string;
  messages: StoredMessage[];
  last_customer_message_at: string | null;
  updated_at: string;
}

export interface Reminder {
  id: string;
  business_id: string;
  customer_id: string;
  kind: string;
  send_at: string;
  template_name: string;
  template_language: string;
  template_params: string[];
  related_table: string | null;
  related_id: string | null;
  status: "pending" | "sent" | "failed" | "cancelled";
  attempts: number;
}
