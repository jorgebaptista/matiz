// Vulgar words and slurs in Portuguese and English, without accents or doubled letters.
// Leave out words with an ordinary meaning in either language, such as "puto", "bicha" or "cock".
const OFFENSIVE = new RegExp("^(?:" + [
  "caralh\\w*", "crl", "merd\\w*", "fod(?:a|as|e|em|er|es|eu|ida|idas|ido|idos|ase|endo|ilhao)", "fdp", "pqp",
  "put(?:a|as|edo|eiro|eiros|inha|ona)", "conas?", "cabr(?:ao|oes|ona|onas)", "paneleir\\w*", "fufas?", "pichas?",
  "colhoes", "punhet\\w*", "cus?", "cag(?:ar|ado|ada|alhao|ao|uei)", "monhes?", "escarumbas?", "maricas",
  "\\w*fuck\\w*", "fck", "(?:bul|dip)?shit(?:s|y|er|ing|head|heads)?", "cunts?", "bitch\\w*", "as(?:hole|holes)", "arseholes?", "pus(?:y|ies)",
  "nig(?:er|ers|a|as)", "fag(?:ot|ots|s)?", "whores?", "sluts?", "wank\\w*", "twats?", "motherf\\w*",
].join("|") + ")$");
const LOOKALIKES = { 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t", "@": "a", $: "s" };

/** Whether text contains an offensive word, including accents, stretched letters, digits or s p a c e s used to hide it. */
export function isOffensive(text) {
  const plain = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[013457@$]/g, sign => LOOKALIKES[sign]);
  const words = plain.split(/[^a-z]+/).filter(Boolean);
  const spelled = plain.match(/(?<![a-z])[a-z](?:[^a-z]+[a-z](?![a-z]))+/g) ?? [];
  return [...words, ...spelled.map(letters => letters.replace(/[^a-z]/g, ""))]
    .some(word => OFFENSIVE.test(word.replace(/(.)\1+/g, "$1")));
}
