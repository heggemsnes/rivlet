# rivlet-cli

The `rivlet` command: check, migrate, draw and export Rivlet animations. It also has an MCP server, so that an AI can write an animation and look at the result. It runs in Node 20 or newer and in Bun, and needs no browser and no other packages.

```sh
npm install --global rivlet-cli
rivlet --help
```

| Command | |
|---|---|
| `rivlet validate icon.rivlet.json` | Checks the file with the engine that plays it. Tells what is in it, or the exact mistake. |
| `rivlet inspect file [--json]` | Looks into a `.rivlet.json`, `.riv`, `.lottie` or Lottie `.json` file. |
| `rivlet migrate old.lottie -o icon.rivlet.json` | Turns Lottie or Rive into Rivlet. `--interactive hover`, `click` or `scroll` says what plays a Lottie. |
| `rivlet import-svg icon.svg -o icon.rivlet.json` | Turns an SVG into a file that is ready for timelines. |
| `rivlet render icon.rivlet.json -o check.png` | Draws one frame, or a filmstrip with `--times 0,200,450,800`. |
| `rivlet export icon.rivlet.json -o icon.html` | Makes one page with everything inside, or one frame with `-o icon.svg`. |
| `rivlet mcp` | Starts the MCP server. |

`-o -` writes to stdout, and `-` as a file reads from stdin. The exit code is 0 when it went well, 1 when something was wrong with a file, and 2 when the command was written wrong.

## Filmstrips

```sh
rivlet render bell.rivlet.json --times 0,200,450,800 --hover -o bell.png
```

All inputs are set at 0 ms: `--hover`, `--fire clickTrigger`, `--bool Visible=true` and `--number level=3`. `--size` is the longest side of each frame, and `--bg` is `light`, `dark`, `checker` or `transparent`.

## MCP

Claude Code:

```sh
claude mcp add rivlet -- npx -y rivlet-cli mcp
```

Other clients, such as Claude Desktop and Cursor:

```json
{
  "mcpServers": {
    "rivlet": { "command": "npx", "args": ["-y", "rivlet-cli", "mcp"] }
  }
}
```

| Tool | |
|---|---|
| `rivlet_schema` | How to write the format, with examples that work |
| `rivlet_validate` | What is in a document, or the exact mistake |
| `rivlet_import_svg` | An SVG as a document |
| `rivlet_migrate` | Lottie or Rive as a document, with warnings about what was left out |
| `rivlet_render_preview` | A filmstrip as an image, and the state at each time |
| `rivlet_export` | An HTML page, or a frame as SVG |

The resource `rivlet://format` is the whole format reference. The server reads and writes the paths that it is given, with your rights, and only writes `.json`, `.png`, `.html` and `.svg` files.

MIT
