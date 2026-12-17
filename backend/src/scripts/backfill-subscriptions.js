/**
 * One-time idempotent backfill script to assign a 1-year subscription expiry
 * date to existing hospitals that currently have `subscriptionExpiresAt: null`.
 *
 * Usage:
 *   node src/scripts/backfill-subscriptions.js
 */

import dotenv from "dotenv";
dotenv.config();

import mongoose from "mongoose";
import Hospital from "../models/Hospital.js";
import { computeDefaultExpiry } from "../utils/subscription.js";

const run = async () => {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) {
    console.error("MONGODB_URI is not set");
    process.exit(1);
  }

  await mongoose.connect(uri);
  const hospitals = await Hospital.find({
    role: { $ne: "admin" },
    $or: [{ subscriptionExpiresAt: null }, { subscriptionExpiresAt: { $exists: false } }],
  }).select("_id hospitalName createdAt subscriptionType");

  let updated = 0;
  for (const hospital of hospitals) {
    const baseDate = hospital.createdAt || new Date();
    hospital.subscriptionType = hospital.subscriptionType || "subscription";
    hospital.subscriptionStartsAt = baseDate;
    hospital.subscriptionExpiresAt = computeDefaultExpiry("subscription", { now: baseDate });
    await hospital.save();
    updated += 1;
  }

  console.log(`Backfilled ${updated} hospital(s).`);
  await mongoose.disconnect();
};

run().catch((err) => {
  console.error("Backfill failed:", err);
  process.exit(1);
});
