import { Plugin } from "obsidian";
import { Autos } from "./plugin/autos.mjs";
import { Core } from "./plugin/core.mjs";
import { Library } from "./plugin/library.mjs";
import { Links } from "./plugin/links.mjs";
import { Processes } from "./plugin/processes.mjs";
import { Reach } from "./plugin/reach.mjs";
import { Runs } from "./plugin/runs.mjs";
import { Seal } from "./plugin/seal.mjs";
import { Shelf } from "./plugin/shelf.mjs";
import { Traces } from "./plugin/traces.mjs";

// Плагин собран из частей: каждая отвечает за своё и лежит отдельным файлом в plugin/.
export default class ConstructorPlugin extends [Core, Links, Reach, Library, Autos, Seal, Processes, Shelf, Runs, Traces].reduce((Base, part) => part(Base), Plugin) {}
