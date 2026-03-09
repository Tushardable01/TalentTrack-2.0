import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { authTables } from "@convex-dev/auth/server";

const applicationTables = {
  profiles: defineTable({
    userId: v.id("users"),
    role: v.union(v.literal("student"), v.literal("company"), v.literal("admin")),
    isApproved: v.boolean(),
    name: v.optional(v.string()),
    // Student fields
    studentId: v.optional(v.string()),
    branch: v.optional(v.string()),
    cgpa: v.optional(v.number()),
    graduationYear: v.optional(v.number()),
    skills: v.optional(v.array(v.string())),
    phone: v.optional(v.string()),
    resumeId: v.optional(v.id("_storage")),
    // Company fields
    companyName: v.optional(v.string()),
    companyDescription: v.optional(v.string()),
    website: v.optional(v.string()),
    industry: v.optional(v.string()),
  })
    .index("by_user", ["userId"])
    .index("by_role", ["role"])
    .index("by_company_approval", ["role", "isApproved"]),

  jobs: defineTable({
    companyId: v.id("users"),
    title: v.string(),
    description: v.string(),
    requirements: v.array(v.string()),
    package: v.number(),
    location: v.string(),
    jobType: v.union(v.literal("full-time"), v.literal("internship")),
    eligibilityCriteria: v.object({
      minCgpa: v.number(),
      branches: v.array(v.string()),
      graduationYear: v.number(),
    }),
    deadline: v.number(),
    maxApplications: v.optional(v.number()),
    isActive: v.boolean(),
  })
    .index("by_company", ["companyId"])
    .index("by_active", ["isActive"]),

  applications: defineTable({
    studentId: v.id("users"),
    jobId: v.id("jobs"),
    status: v.union(
      v.literal("applied"),
      v.literal("shortlisted"),
      v.literal("rejected"),
      v.literal("selected")
    ),
    appliedAt: v.number(),
    notes: v.optional(v.string()),
    interviewDate: v.optional(v.number()),
  })
    .index("by_student", ["studentId"])
    .index("by_job", ["jobId"])
    .index("by_status", ["status"])
    .index("by_student_job", ["studentId", "jobId"]),

  notifications: defineTable({
    userId: v.id("users"),
    type: v.union(
      v.literal("application_status"),
      v.literal("job_posted"),
      v.literal("interview_scheduled")
    ),
    title: v.string(),
    message: v.string(),
    isRead: v.boolean(),
    relatedId: v.optional(v.string()), // applicationId or jobId
    createdAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_read", ["userId", "isRead"]),
};

export default defineSchema({
  ...authTables,
  ...applicationTables,
});
