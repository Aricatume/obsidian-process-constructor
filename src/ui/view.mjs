import { ItemView } from "obsidian";
import { AutoScreen } from "./screens/auto.mjs";
import { Chain } from "./screens/chain.mjs";
import { Fill } from "./screens/fill.mjs";
import { Frame } from "./screens/frame.mjs";
import { LibraryScreen } from "./screens/library.mjs";
import { List } from "./screens/list.mjs";
import { Process } from "./screens/process.mjs";
import { Start } from "./screens/start.mjs";
import { Thought } from "./screens/thought.mjs";

// Главное окно собрано из экранов: каждый лежит отдельным файлом в screens/.
export class ConstructorView extends [Frame, Start, Thought, Fill, List, LibraryScreen, AutoScreen, Chain, Process].reduce((Base, part) => part(Base), ItemView) {}
