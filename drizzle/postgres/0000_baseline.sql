DO $$ BEGIN CREATE TYPE "public"."cmd_status" AS ENUM('success', 'error', 'running'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE TYPE "public"."deploy_method" AS ENUM('tunnel', 'pages', 'workers'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE TYPE "public"."deploy_status" AS ENUM('pending', 'in_progress', 'success', 'error'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE TYPE "public"."log_level" AS ENUM('info', 'warn', 'error', 'success'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE TYPE "public"."role" AS ENUM('user', 'admin'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE TYPE "public"."site_type" AS ENUM('react', 'angular', 'mvc', 'static', 'node', 'python'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN CREATE TYPE "public"."status" AS ENUM('stopped', 'running', 'error'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cf_settings" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" text NOT NULL,
	"apiToken" text,
	"accountId" varchar(64),
	"baseDomain" varchar(255) DEFAULT 'ademartognasca.com.br',
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "command_history" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" text NOT NULL,
	"command" text NOT NULL,
	"output" text,
	"status" "cmd_status" DEFAULT 'running' NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "deployment_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"deploymentId" integer NOT NULL,
	"level" "log_level" DEFAULT 'info' NOT NULL,
	"message" text NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "deployments" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" text NOT NULL,
	"siteId" integer NOT NULL,
	"status" "deploy_status" DEFAULT 'pending' NOT NULL,
	"deploymentMethod" "deploy_method" NOT NULL,
	"tunnelUrl" varchar(255),
	"errorMessage" text,
	"startedAt" timestamp DEFAULT now() NOT NULL,
	"completedAt" timestamp
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "sites_config" (
	"id" serial PRIMARY KEY NOT NULL,
	"userId" text NOT NULL,
	"name" varchar(255) NOT NULL,
	"type" "site_type" NOT NULL,
	"port" integer NOT NULL,
	"dockerEnabled" integer DEFAULT 1 NOT NULL,
	"domain" varchar(255) NOT NULL,
	"dockerImage" varchar(255),
	"dockerfile" text,
	"buildCommand" varchar(255),
	"startCommand" varchar(255),
	"status" "status" DEFAULT 'stopped' NOT NULL,
	"deploymentMethod" "deploy_method" DEFAULT 'tunnel' NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"openId" varchar(64) NOT NULL,
	"name" text,
	"email" varchar(320),
	"loginMethod" varchar(64),
	"role" "role" DEFAULT 'user' NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL,
	"lastSignedIn" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "users_openId_unique" UNIQUE("openId")
);
