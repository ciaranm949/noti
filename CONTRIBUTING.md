# Contributing

Bug reports and pull requests are welcome.

- Run `make lint` and `node --test core/test/*.test.js` before sending a change. `make shell-test` runs the GNOME extension in a headless GNOME Shell, and `sh desktop/scripts/linux-self-test.sh out` runs the desktop app's self test.
- Shared logic lives in `core/` and has unit tests. The GNOME extension inlines it with `scripts/inline-core.py`, so top level names in `core/` must be unique.
- See [docs/development.md](docs/development.md) for the layout and how to build each part.
- Keep changes small and say in the description how you tested them. For a visible change, include a screenshot.
