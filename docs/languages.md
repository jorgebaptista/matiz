# Contribute a language

Each language needs a vocabulary pack and an interface translation. Use the shipped English files as examples, replacing `en-GB` with your locale tag.

## 1. Choose the locale and create the files

Use a canonical BCP47 tag, including its usual case: `en-GB`, `fr-FR` or `pt-BR`. Check it locally with `node -p "Intl.getCanonicalLocales('en-GB')[0]"`. The tag must match both filenames and both `locale` fields exactly.

Add:

- `packs/en-GB.json`: playable vocabulary, levels and editorial credits.
- `locales/en-GB.json`: complete interface translation and page metadata.
- Optionally, `editorial/en-GB.json`: suggestions still being drafted.

Packs are discovered automatically. Every pack needs a matching locale file; orphan locale or draft files fail validation. Finish the translation before submitting: there is no fallback language.

## 2. Write a playable pack

A minimal English pack has this shape:

```json
{
  "locale": "en-GB",
  "levels": [
    {
      "id": "0",
      "name": "First steps",
      "words": [
        {
          "id": "ponder-consider",
          "word": "ponder",
          "answer": "consider",
          "alternatives": ["confirm", "forget", "promise"],
          "example": "She paused to ponder the two options.",
          "origin": "human-written",
          "status": "pilot"
        }
      ]
    }
  ]
}
```

Write original questions for fluent speakers. An optional `phrase` gives context before the answer. Follow the [one-best-answer review](../CONTRIBUTING.md#review-words-and-levels). The four choices and target must differ, ignoring case and surrounding whitespace. Targets and IDs must be unique across playable and draft entries.

Level IDs are unique numeric strings. Array order controls difficulty order. Every level needs a name and at least one regular practice word without `dailyOn`. Rounds contain up to five words, so small starter packs work too. The introductory band `"0"` is optional for practice. [Daily words](../CONTRIBUTING.md#schedule-daily-words) need all four bands from `"0"` to `"3"`.

Keep published word and level IDs stable to preserve saves. Changes to published answers or choices require checking saved rounds.

`origin` is `human-written` or `ai-drafted`; preserve it after editing. Playable status is `pilot` or `reviewed`. Reviewed entries also need an original `sense`, HTTPS `references`, and `reviewedBy` with the fluent reviewer's agreed public credit. Normal builds include pilot questions; `npm run build:reviewed` rejects them.

## 3. Translate every interface string

Copy a shipped locale file to a new file named for your language, update its locale and metadata, and translate **every** value in `strings`. Keep all key names. These top-level fields are the stable interface for the separate static site generator:

```json
{
  "locale": "en-GB",
  "languageName": "British English",
  "title": "Matiz · Synonyms",
  "description": "New words and reviews in rounds of up to five."
}
```

That snippet shows metadata only: your actual file must also contain the complete `strings` object copied from PT-PT. `languageName` is the language's own name (endonym); it appears in the game's header. `title` becomes the HTML title. `description` supplies both the HTML description and the game's introduction. Keep them plain text.

Translate prompts, buttons, collection/status labels, feedback, review text, the storage warning and all visible credits labels and explanatory text. `heroArt` supplies the decorative letters; use three characters that fit the language. Credit the upstream projects accurately and adapt the sentence about who wrote the language's questions. Legal notice bodies remain bundled unchanged from the repository's licence files; translators change their visible headings only.

Templates use named placeholders. Keep each name and its occurrence count exactly as in PT-PT; reorder them freely. For example:

```json
"wordPosition": "Word {count} of {total}",
"yourAnswer": "You chose “{answer}”.",
"nextReview": "Next review · {when}",
"answerRunTip": {
  "one": "{count} correct. Keep going!",
  "other": "{count} in a row. Keep going!"
}
```

Any message containing `{count}` may be a plain template or a plural object. A plural object must include every cardinal category used by the locale, including `other`. Find those categories with:

```sh
node -p "new Intl.PluralRules('en-GB').resolvedOptions().pluralCategories"
```

Each plural variant must retain the same placeholders. English needs `one` and `other`; other languages may require `zero`, `two`, `few` or `many`. Dates use the pack's locale. Plain strings and substituted values are escaped as text, so do not put HTML in translations.

## 4. Keep drafts separate

An optional `editorial/en-GB.json` has this shape:

```json
{
  "locale": "en-GB",
  "words": []
}
```

For each suggestion, use the same word fields, set `status` to `draft`, add an original `sense`, HTTPS `references`, and a nonnegative integer `targetLevel`. Drafts are checked alongside the pack but never bundled. Once reviewed, move an entry to a playable level, remove `targetLevel`, set `status` to `reviewed` and add `reviewedBy`. Preserve its origin and references.

## 5. Check, build and play

Follow the [setup and checks](development.md). Validation checks locale identity, UI keys, placeholders, plural variants and word records. Invalid locales fail the build.

`npm run build` builds all `packs/*.json` using the shared engine:

| Pack | Standalone output | Site copy/link |
| --- | --- | --- |
| `pt-PT` | `dist/index.html` | `jogar/index.html` |
| `en-GB` | `dist/en-GB/index.html` | `jogar/en-GB/index.html` |

Each HTML file includes its own vocabulary, translated UI, JavaScript, CSS, fonts and notices. Open the file directly and play with networking disabled. No runtime locale fetch or language service is needed. The English home page lists each playable pack automatically. The site builder also creates `editions/<locale>/` with the translated title, description, sample question and play link. Use a fresh build output directory when retiring a locale; builds overwrite current files without purging old output folders.

Each edition keeps progress in `matiz.<locale>.v1` on the current device and browser. An exported progress file covers every edition. Android opens PT-PT on first launch, then remembers the language selected on the game's home screen. Downloaded HTML files open directly in their own language.

Play your edition at phone width: finish a round, reload during feedback, return home, open the word collection and read the credits. Have a fluent speaker check the wording and choices; automated checks cannot judge them.
