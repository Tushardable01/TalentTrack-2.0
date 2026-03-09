import { v } from "convex/values";
import { mutation, query, internalMutation } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";

export const applyForJob = mutation({
  args: { jobId: v.id("jobs") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Not authenticated");
    }

    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();

    if (!profile || profile.role !== "student") {
      throw new Error("Only students can apply for jobs");
    }

    // Check if already applied
    const existingApplication = await ctx.db
      .query("applications")
      .withIndex("by_student_job", (q) => 
        q.eq("studentId", userId).eq("jobId", args.jobId)
      )
      .unique();

    if (existingApplication) {
      throw new Error("Already applied for this job");
    }

    // Check job eligibility
    const job = await ctx.db.get(args.jobId);
    if (!job || !job.isActive) {
      throw new Error("Job not available");
    }

    if (job.deadline < Date.now()) {
      throw new Error("We're sorry, but the application deadline for this position has expired. Please check other available opportunities.");
    }

    // Check eligibility criteria
    if (profile.cgpa && profile.cgpa < job.eligibilityCriteria.minCgpa) {
      throw new Error("CGPA requirement not met");
    }

    if (profile.branch && !job.eligibilityCriteria.branches.includes(profile.branch)) {
      throw new Error("Branch eligibility not met");
    }

    if (profile.graduationYear && profile.graduationYear !== job.eligibilityCriteria.graduationYear) {
      throw new Error("Graduation year requirement not met");
    }

    return await ctx.db.insert("applications", {
      studentId: userId,
      jobId: args.jobId,
      status: "applied",
      appliedAt: Date.now(),
    });
  },
});

export const getApplications = query({
  args: {
    studentId: v.optional(v.id("users")),
    jobId: v.optional(v.id("jobs")),
    status: v.optional(v.union(
      v.literal("applied"),
      v.literal("shortlisted"),
      v.literal("rejected"),
      v.literal("selected")
    )),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Not authenticated");
    }

    // Check user role to determine filtering
    const userProfile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();

    let applications;

    if (args.studentId) {
      applications = await ctx.db
        .query("applications")
        .withIndex("by_student", (q) => q.eq("studentId", args.studentId!))
        .collect();
    } else if (args.jobId) {
      applications = await ctx.db
        .query("applications")
        .withIndex("by_job", (q) => q.eq("jobId", args.jobId!))
        .collect();
    } else if (args.status) {
      applications = await ctx.db
        .query("applications")
        .withIndex("by_status", (q) => q.eq("status", args.status!))
        .collect();
    } else {
      applications = await ctx.db.query("applications").collect();
    }

    // Filter out rejected applications for company users
    if (userProfile?.role === "company") {
      applications = applications.filter(app => app.status !== "rejected");
    }

    // Get job and student details
    const applicationsWithDetails = await Promise.all(
      applications.map(async (app) => {
        const job = await ctx.db.get(app.jobId);
        const studentProfile = await ctx.db
          .query("profiles")
          .withIndex("by_user", (q) => q.eq("userId", app.studentId))
          .unique();
        
        const student = await ctx.db.get(app.studentId);

        // Get resume URL if available
        let resumeUrl = null;
        if (studentProfile?.resumeId) {
          resumeUrl = await ctx.storage.getUrl(studentProfile.resumeId);
        }

        return {
          ...app,
          job: job || { title: "[Deleted Job]", companyName: "Unknown Company" },
          student: {
            ...student,
            profile: studentProfile,
          },
          resumeUrl,
        };
      })
    );

    return applicationsWithDetails;
  },
});

export const updateApplicationStatus = mutation({
  args: {
    applicationId: v.id("applications"),
    status: v.union(
      v.literal("applied"),
      v.literal("shortlisted"),
      v.literal("rejected"),
      v.literal("selected")
    ),
    notes: v.optional(v.string()),
    interviewDate: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Not authenticated");
    }

    const application = await ctx.db.get(args.applicationId);
    if (!application) {
      throw new Error("Application not found");
    }

    const job = await ctx.db.get(application.jobId);
    if (!job) {
      throw new Error("Job not found");
    }

    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();

    if (!profile || (profile.role !== "admin" && job.companyId !== userId)) {
      throw new Error("Not authorized");
    }

    // Update application status
    const updatedApplication = await ctx.db.patch(args.applicationId, {
      status: args.status,
      notes: args.notes,
      interviewDate: args.interviewDate,
    });

    // Create notification for student
    let notificationTitle = "";
    let notificationMessage = "";

    switch (args.status) {
      case "shortlisted":
        notificationTitle = "🎉 Application Shortlisted!";
        notificationMessage = `Congratulations! You have been shortlisted for the ${job.title} position at ${profile.companyName}. Please prepare for the next round.`;
        break;
      case "selected":
        notificationTitle = "🎊 Congratulations! You're Selected!";
        notificationMessage = `Amazing news! You have been selected for the ${job.title} position at ${profile.companyName}. Welcome to the team!`;
        break;
      case "rejected":
        notificationTitle = "Application Status Update";
        notificationMessage = `Thank you for your interest in the ${job.title} position at ${profile.companyName}. After careful consideration, we have decided to move forward with other candidates whose qualifications more closely match our current requirements. We encourage you to apply for future opportunities that align with your skills and experience. We wish you the best in your career endeavors.`;
        break;
    }

    if (notificationTitle) {
      await ctx.db.insert("notifications", {
        userId: application.studentId,
        type: "application_status",
        title: notificationTitle,
        message: notificationMessage,
        relatedId: args.applicationId,
        isRead: false,
        createdAt: Date.now(),
      });
    }

    return updatedApplication;
  },
});

export const getMyApplications = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return [];
    }

    const applications = await ctx.db
      .query("applications")
      .withIndex("by_student", (q) => q.eq("studentId", userId))
      .collect();

    const applicationsWithJobs = await Promise.all(
      applications.map(async (app) => {
        const job = await ctx.db.get(app.jobId);
        const companyProfile = job ? await ctx.db
          .query("profiles")
          .withIndex("by_user", (q) => q.eq("userId", job.companyId))
          .unique() : null;

        return {
          ...app,
          job: job ? {
            ...job,
            companyName: companyProfile?.companyName || "Unknown Company",
          } : {
            title: "[Job No Longer Available]",
            companyName: "Unknown Company",
            package: 0,
            location: "N/A"
          },
        };
      })
    );

    return applicationsWithJobs;
  },
});

export const getResumeUrl = query({
  args: { studentId: v.id("users") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("Not authenticated");
    }

    // Check if user is authorized to view this resume
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();

    if (!profile || (profile.role !== "admin" && profile.role !== "company")) {
      throw new Error("Not authorized to view resume");
    }

    const studentProfile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", args.studentId))
      .unique();

    if (!studentProfile?.resumeId) {
      return null;
    }

    return await ctx.storage.getUrl(studentProfile.resumeId);
  },
});
