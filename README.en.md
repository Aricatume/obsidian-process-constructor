<div align="center">

<img src="docs/release-hero-en.svg" alt="Process Constructor" width="100%" />

<br/>

<a href="README.en.md"><img src="https://img.shields.io/badge/%F0%9F%87%AC%F0%9F%87%A7_English-Selected-7C3AED?style=for-the-badge" alt="English" /></a>
<a href="README.md"><img src="https://img.shields.io/badge/%F0%9F%87%B7%F0%9F%87%BA_%D0%A0%D1%83%D1%81%D1%81%D0%BA%D0%B8%D0%B9-%D0%9F%D0%B5%D1%80%D0%B5%D0%BA%D0%BB%D1%8E%D1%87%D0%B8%D1%82%D1%8C-1E293B?style=for-the-badge" alt="Русский" /></a>
<a href="https://aricatume.github.io/obsidian-process-constructor/?lang=en"><img src="https://img.shields.io/badge/%F0%9F%8C%90_Live_Website-Open-0D9488?style=for-the-badge" alt="Website" /></a>
<a href="../../releases/latest"><img src="https://img.shields.io/badge/%E2%AC%87_Download-Latest-10B981?style=for-the-badge" alt="Download" /></a>
<a href="https://web.tribute.tg/d/XkS"><img src="https://img.shields.io/badge/%E2%99%A5_Support-Tribute-EC4899?style=for-the-badge" alt="Support on Tribute" /></a>

</div>

---

## Tell it which chore you are sick of. It builds a working process.

No code. No cloud. No subscription. On your own computer, right inside Obsidian.

> **Please note:** the plugin interface, the ready processes and the lessons are in Russian for now. An English interface is in the works. This page is here so you can see where it is going.

**[Download the ready vault](../../releases/latest)** · [Install](#install) · [What is tested and what is not](#what-is-tested-and-what-is-not)

You open the tenth contract to find one date and one amount. You read thirty emails to catch the three that matter. You copy orders from a chat into a spreadsheet. There is nothing to think about here, yet half the day is gone.

Write about it as you would to a friend:

> I have customer reviews and want to answer them warmly and briefly, but I always end up promising too much, discounts and so on.

As you type, the plugin shows what it has understood and asks for what is missing.

![The story about reviews with hints below it](docs/hints.png)

Then you get a process: a few lines of plain language. Anyone can read it. Don't like a line? Rewrite it, like in any note.

![A story about reviews turned into a five-step process](docs/thought.png)

## AI that is not allowed to make things up

A chatbot writes beautifully and lies just as beautifully. Here the model is kept away from the things it lies about.

- Code adds up the numbers.
- Code checks dates and rules.
- Most of the time the model says yes or no, picks from a list, or points at a place in the document.
- It writes freely only where you really need text.

That is why a small model is enough. It needs about 6 GB of memory, not a server room.

![Two tables compared: three differences, zero model calls](docs/match.png)

*A supplier's statement against your own records. Model calls: zero. Code found everything in under a second.*

## Your contracts stay home

The model lives on your computer. With it, your contracts and financial tables are not sent anywhere. If you want a cloud model, you connect it yourself, and the plugin asks first.

## Teach it once, then it runs on its own

Like an answer? Save it as an example. The process takes an exam on your examples several times in a row and gets locked. After that it can run on a schedule or pick up a file dropped into a folder. Obsidian has to be open. Nothing goes out to Telegram or your server without your "yes".

## What to hand over today

- **An invoice:** a new row in your Excel table. If the tax ID or the total does not add up, it writes nothing and tells you why.
- **A client's email:** a finished contract on your own Word template, with the total worked out by code.
- **A contract:** dates, amounts and parties in a table.
- **Rules or a manual:** ask in your own words, get the exact passage, word for word.
- **A long document:** a map of where it contradicts itself, where its sums are wrong, and what is valid now.
- **Meeting notes:** who does what, and by when.
- **Supplier offers:** one table with price, delivery, payment and warranty.
- **A note or a report:** a PowerPoint deck.
- **Your inbox:** a short summary of who is waiting for what. It reads PDF, Word and Excel attachments too.
- **Excel:** "what if we raise the price by 5%?", and the workbook is recalculated.
- **An event from your API, Kafka or RabbitMQ:** it arrives, the process does its job, the answer goes on after your "yes".

![Four slides from a deck about a garden](docs/slides.png)

*Four slides out of seven, built from an ordinary note. Code drew the charts and worked out the percentages. Shown in LibreOffice.*

There are twenty-six ready processes, and most of them come with a sample inside.

## Install

1. Install [Obsidian](https://obsidian.md) 1.11.4 or newer.
2. Install [Ollama](https://ollama.com/download), start it, open a terminal and run `ollama pull qwen3.5:9b`. The download is about 6.6 GB, and the model takes about 6 GB of memory.
3. From the [latest release](../../releases/latest) download `process-constructor-vault-0.7.11.zip` and unzip it. In Obsidian choose "Open folder as vault" and pick the unzipped folder.
4. When Obsidian asks whether you trust the author, allow plugins. Click the puzzle icon on the left. A green dot at the top right means the model is connected.

To add the plugin to your own vault instead, download `process-constructor-0.7.11.zip`, put the `process-constructor` folder into `.obsidian/plugins/`, restart Obsidian and enable the plugin in the settings.

## Support the Project

Plain Steps is free, local-first, ad-free, and has zero subscriptions. If it saves you hours of routine work:

- 💜 **Donate via Tribute:** [https://web.tribute.tg/d/XkS](https://web.tribute.tg/d/XkS)
- 💻 **Hardware Goal — MacBook for macOS builds & testing:** [https://t.me/tribute/app?startapp=g6cI](https://t.me/tribute/app?startapp=g6cI)
- **USDT (TRC-20):** `TG3fqtmF88dsYrLCdvDxjsJ9SrFmEmTB4z`
- **USDT (ERC-20 / ETH):** `0xfefad077801a902f65bb34a2ffcdf2c2fd398936`
- **USDT (Solana):** `BHbuUXz2fkkn6qwdbwfLoSMTtCjct2vKcECRGRGbtwHh`
- **USDT (TON):** `UQByPdwx7uUEXLPt-y0XQFOjFlUsFnLbrD2D6OaOdW3hKoJp`

## MCP Server for Coding Agents (OpenCode, Claude Code, Cursor)

This repository ships a zero-dependency stdio MCP server at [`mcp/server.mjs`](mcp/server.mjs) (see [`AGENTS.md`](AGENTS.md) and [`llms.txt`](llms.txt)): connect it to an Obsidian vault to let frontier agents author and typecheck workflows directly.

## Where your texts go

There are no ads, no tracking and no paid features. The plugin contacts only the following:

| Where | When and why |
|---|---|
| Ollama, llama.cpp or another server at the address you set | questions to the model. By default this is your own computer |
| Claude, OpenAI, DeepSeek, Kimi, OpenRouter | only if you connect a cloud model. You need your own account and key, and these services charge money. The plugin asks before the first request |
| api.github.com and raw.githubusercontent.com | when you download open instructions and skills in the Library tab |
| your mail server and api.telegram.org | only if you connect your mail or your own bot |
| your API, Kafka or RabbitMQ | only if you add that connection |

- **Files outside the vault:** only the ones you pick or drop in yourself.
- **Other programs:** a button in the settings starts the model server with a command you can see and edit.
- **Keys and passwords** are kept in Obsidian's secret storage, not in notes.
- **Training records:** by default the questions to the model and its answers are saved in a folder inside your vault. You can turn this off in the settings.

## What is tested and what is not

This is an early version. Double-check anything important.

**Tested**
- Automated code tests pass.
- The ready vault was opened in Obsidian 1.12.7 on Linux, and the plugin found the model by itself.
- The ready processes were tried with a live `qwen3.5:9b`. The pictures above come from real runs on the plugin's own samples.
- With Ollama it has run on macOS (version 0.7.0) and Linux (version 0.7.11).
- Mail was tried on a test server, Telegram and the API on imitations. Kafka and RabbitMQ were tried on our own servers, outside Obsidian.

**Not tested**
- Windows.
- Real mailboxes and bots, and Kafka or RabbitMQ inside Obsidian.
- Opening the finished documents in Word, Excel and PowerPoint themselves.
- Every cloud provider with a live account.

**Known weak spots**
- The interface is in Russian only.
- If a question is worded very differently from the document, the model may miss the right place.
- Long documents take a long time without a graphics card: a question over 44 pages did not finish in 11 minutes.
- It does not work on phones or tablets.

## Rights

All rights belong to the author, see [LICENSE](LICENSE) for the full terms. You may download the plugin and the lessons, use them yourself, also at work, and read the code. To change, redistribute or embed it, please write in [Issues](../../issues) first.

Skill cards inside the plugin are retold from github/spec-kit (MIT) and anthropics/skills (Apache 2.0), their terms are in [ЛИЦЕНЗИИ.txt](ЛИЦЕНЗИИ.txt). The plugin is not affiliated with Obsidian, GitHub or Anthropic.
