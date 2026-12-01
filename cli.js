#!/usr/bin/env node
const { parseArgs } = require("node:util");
const { spawn } = require("node:child_process");
const { mkdirSync, writeFileSync, existsSync } = require("node:fs");
const path = require("node:path");

const c = {
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
};

const HELP = `
Usage: create-express-ts <project-name> [options]

Scaffold a Node.js + TypeScript + Express starter.

Options:
  -h, --help        Show this help
  --no-install      Skip npm install (files only)
`;

// ---------- templates ----------

const pkgJson = (name) =>
  JSON.stringify(
    {
      name,
      version: "1.0.0",
      type: "commonjs",
      main: "dist/index.js",
      scripts: {
        dev: "tsx watch src/index.ts",
        build: "tsc",
        start: "node dist/index.js",
      },
      dependencies: { express: "^4.19.2" },
      devDependencies: {
        "@types/express": "^4.17.21",
        "@types/node": "^20.14.0",
        tsx: "^4.16.0",
        typescript: "^5.4.5",
      },
    },
    null,
    2
  ) + "\n";

const tsconfigJson =
  JSON.stringify(
    {
      compilerOptions: {
        target: "ES2020",
        module: "commonjs",
        lib: ["ES2020", "DOM"],
        rootDir: "./src",
        types: ['node'],
        outDir: "./dist",
        strict: true,
        esModuleInterop: true,
        skipLibCheck: true,
        forceConsistentCasingInFileNames: true,
        resolveJsonModule: true,
        moduleResolution: "node",
        sourceMap: true,
      },
      include: ["src/**/*"],
      exclude: ["node_modules", "dist"],
    },
    null,
    2
  ) + "\n";

const gitignore = `node_modules
dist
.env
*.log
`;

const indexTs = `import express from "express";
import {userRouter} from "./router/user.router";


const app = express();
app.use(userRouter)
const PORT = process.env.PORT || 3000;

app.use(express.json());

app.get("/", (_req, res) => {
  res.json({ message: "Hello from Express + TypeScript!" });
});

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", timestamp: Date.now() });
});

app.listen(PORT, () => {
  console.log(\`🚀 Server running at http://localhost:\${PORT}\`);
});
`;

const userTypeDef = `import {ObjectId} from "mongodb"
export type User = {
  _id: ObjectId;
  name: string;
  email: string;
  phone: string;
  address: {
    street: string;
    zip: string;
    province: string;
    city: string;
    country: string
  }
  avatar: string
  role: "USER" | "ADMIN"
  createdAt: string;
  updatedAt: string
}
  
export interface UserModel extends Model<User> {
  createUser: (payload: { name: string, password: string, email: string }) => Promise<User>
  login: (email: string, password: string) => Promise<User>;
}
`

const userSchemaDef = `import {Schema} from 'mongoose';
import {User} from '../../types/user.types.ts';

const AddressSchema = new Schema({
  street: String,
  zip: String,
  province: String,
  city: String,
  country: String
})

export const UserSchema = new Schema<User>({
  name: {type: String, required: true},
  email: {type: String, required: true, unique: true}
  phone: {type: String, required: true},
  address: AddressSchema,
  avatar: String,
  role: {type: String, default: "USER" }
}) 
`

const userModelDef = `import { UserSchema } from "../schemas/user.schema";
import { CreditCard, User, UserModel } from "../../types";
import { model } from "mongoose";
import { CreateToken, HashPassword, VerifyHash } from "../../helper";


UserSchema.statics.createUser = async function (payload: { name: string, password: string, email: string, role: 'USER' | 'ADMIN' }) {
    const user = await this.create(payload);
    user.password = HashPassword(payload.password)
    const savedUser = await user.save()
    const token = CreateToken({ _id: savedUser._id.toString(), email: savedUser.email, phone: savedUser.phone, role: savedUser.role });
    return { token, user: savedUser }
}

UserSchema.statics.login = async function (email: string, password: string) {
    const user = await this.findOne({ email })
    if (!user) throw Error("Auth error: invalid credentails")
    const passwordVerification = VerifyHash(password, user.password)
    if (passwordVerification) {
        const token = CreateToken({ _id: user._id.toString(), email: user.email, phone: user.phone, role: user.role });
        return { token, user }
    }
    else throw Error("Auth error: invalid credentails")
}

export const Users = model<User, UserModel>('user', UserSchema)
`
const Controller = `import { Request, Response } from "express";
import { Users } from "../data/models/user.model";
export const CreateAccount = async(req: Request, res: Response) => {
  const body = req.body
  try {
        const user = await Users.createUser(body)
        res.json({ data: user, status: "Account created successfully" })
    } catch (error: any) {
        console.log(error)
        if (error.message.includes('Auth')) res.status(401).json({ message: error.message, data: null })
        else if (error.message.includes('user validation failed: password')) res.status(400).json({ message: "invalid password" })
        else res.status(400).json({ message: "error creating account", data: null })
    }
}

export const Login = async (req: Request, res: Response) => {
    const { email, password } = req.body;
    try {
        const user = await Users.login(email, password)
        res.json({ data: user, status: "login successfully" })
    } catch (error: any) {
        console.log(error)
        if (error.message.includes('Auth')) res.status(401).json({ message: error.message, data: null })
        else res.status(400).json({ message: "error logining account", data: null })
    }
  
}
  

`
// ADD USER CONTROLLER FILE CONTENT

const router = `import { Router } from "express";
import { CreateAccount, Login } from "../controllers/user.controller";
export const userRouter = Router();
userRouter.post("/register", CreateAccount)
userRouter.post("/login", Login)
`

const helper = `import bcrypt from "bcrypt"
import { decode, sign, } from 'jsonwebtoken'
import dotenv from 'dotenv';
import fs from 'fs';
import path from "path";

dotenv.config()

const SECRETE = process.env.JWT_SECRETE || "Test1234"

export const HashPassword = (password: string) => bcrypt.hashSync(password, 12)

// compares a plain password against a hash password and hash are arguments.
export const VerifyHash = (password: string, hash: string) => bcrypt.compareSync(password, hash)

export const CreateToken = (obj: Pick<User, '_id' | 'email' | 'phone' | 'role'>) => {
  return sign(JSON.stringify(obj), SECRETE)
}

export const DecodeJWT = (jwt: string) => {
  return decode(jwt) as Pick<User, '_id' | 'email' | 'phone'>
}

`

// ---------- helpers ----------

function run(cmd, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd,
      stdio: "inherit",
      shell: process.platform === "win32",
    });
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${cmd} exited with code ${code}`))
    );
  });
}

function validateName(name) {
  if (!name) return "project name is required";
  if (name.includes("/") || name.includes("\\")) return "must be a plain folder name (no slashes)";
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name))
    return "must start alphanumeric and contain only letters, numbers, . _ -";
  return null;
}

// ---------- main ----------

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      "no-install": { type: "boolean" },
    },
  });

  if (values.help || positionals.length === 0) {
    console.log(HELP.trim());
    process.exit(values.help ? 0 : 1);
  }

  const name = positionals[0];
  const invalid = validateName(name);
  if (invalid) {
    console.error(c.red(`Error: ${invalid}`));
    process.exit(1);
  }

  const targetDir = path.resolve(process.cwd(), name);
  if (existsSync(targetDir)) {
    console.error(c.red(`Error: directory already exists: ${targetDir}`));
    process.exit(1);
  }

  console.log(`\nCreating ${c.bold(name)} ...`);
  mkdirSync(path.join(targetDir, "src"), { recursive: true });
  mkdirSync(path.join(targetDir, "src/types"), { recursive: true });
  mkdirSync(path.join(targetDir, "src/data/schemas"), { recursive: true });
  mkdirSync(path.join(targetDir, "src/data/models"), { recursive: true })
  mkdirSync(path.join(targetDir, "src/controllers"), {recursive: true })
  mkdirSync(path.join(targetDir, "src/router"), {recursive: true})
  // CREATE SRC/CONTROLLERS/

  const files = {
    "package.json": pkgJson(name),
    "tsconfig.json": tsconfigJson,
    ".gitignore": gitignore,
    "src/types/user.types.ts": userTypeDef,
    "src/data/schemas/user.schema.ts": userSchemaDef,
    "src/index.ts": indexTs,
    "src/data/models/user.model.ts": userModelDef,
    "src/helper.ts": helper,
    "src/controllers/user.controller.ts": Controller,
    "src/router/user.router.ts": router,
  };

  console.log("target directory", targetDir)

  for (const [rel, content] of Object.entries(files)) {
    writeFileSync(path.join(targetDir, rel), content);
    console.log(`  ${c.green("created")} ${rel}`);
  }

  
  if (values["no-install"]) {
    console.log(c.dim("\nSkipped install (--no-install)"));
  } else {
    await run("npm", ["i --save-dev @types/node"])
    console.log("\nInstalling dependencies...\n");
    await run("npm", ["install"], targetDir);
    console.log(c.green("\n✓ Dependencies installed"));
  }

  console.log(`
${c.green("✓ Done!")} Next steps:

  ${c.dim("cd")} ${name}
  ${c.dim("npm run dev")}                        # hot-reload dev server
  ${c.dim("npm run build && npm start")}         # production build + run

  Server: ${c.bold("http://localhost:3000")}
`);
}

main().catch((err) => {
  console.error(c.red(`\nError: ${err.message}`));
  process.exit(1);
});
