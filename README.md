# Postmortem

Free chess game review that runs entirely on your phone. Enter your chess.com username, pick a game, and
Stockfish checks every move in the browser. There is no server, account or fee.

- Accuracy, move verdicts, turning points and accuracy by phase
- Step through a game with the best move, a short explanation and the evaluation
- Retry your own mistakes, or move any piece to test an idea
- Review a whole list of games in one go
- Works offline once installed (only fetching new games needs a connection)

## Put it on your iPhone

1. Host this folder on any static host, such as GitHub Pages (Settings > Pages > Deploy from a branch > main > / (root)).
2. Open the address in Safari, tap Share, then Add to Home Screen.

## Run it on a computer

Needs Node 20 or later. In PowerShell, from this folder:

```powershell
npm start
```

Then open http://localhost:8080. Run the tests with:

```powershell
npm test
```

## Changing the app

There is no build step: edit the files and reload. Raise `VERSION` in `sw.js` each time you publish, or phones keep
the old copy. The rules for each verdict are in `judge()` in `js/review.js`.

Credits and licences are in `ABOUT.txt`. The project is GPL-3.0 because it includes Stockfish.
