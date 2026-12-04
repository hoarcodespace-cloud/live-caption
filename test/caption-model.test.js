const test = require("node:test");
const assert = require("node:assert/strict");
const caption = require("../src/caption-model");

function result(isFinal, start, duration, transcript, words) {
  return {
    type: "Results",
    is_final: isFinal,
    start,
    duration,
    channel: {
      alternatives: [
        {
          transcript,
          words: words.map(([word, punctuated]) => ({
            word,
            punctuated_word: punctuated,
          })),
        },
      ],
    },
  };
}

test("interim text is replaced, then a final result is kept", () => {
  const state = caption.createState();
  caption.applyResult(state, result(false, 0, 0.4, "hel", [["hel", "hel"]]));
  caption.applyResult(state, result(false, 0, 0.8, "hello there", [
    ["hello", "Hello"],
    ["there", "there"],
  ]));
  assert.deepEqual(
    caption.visibleWords(state).map((word) => word.text),
    ["Hello", "there"]
  );
  assert.equal(caption.visibleWords(state).every((word) => word.isTentative), true);
  assert.equal(caption.visibleWords(state).at(-1).isActiveWord, true);
  assert.equal(caption.visibleWords(state)[0].isActiveWord, false);

  caption.applyResult(state, result(true, 0, 1, "hello there", [
    ["hello", "Hello"],
    ["there", "there"],
  ]));
  assert.equal(caption.visibleWords(state).every((word) => word.isTentative), false);
  assert.equal(caption.visibleWords(state).every((word) => word.segmentIndex === 0), true);
});

test("a later phrase is appended after the finalized words", () => {
  const state = caption.createState();
  caption.applyResult(state, result(true, 0, 1, "Hello there", [
    ["hello", "Hello"],
    ["there", "there"],
  ]));
  caption.applyResult(state, result(false, 1, 0.4, "friend", [["friend", "friend."]]));
  assert.deepEqual(
    caption.visibleWords(state).map((word) => [word.text, word.isTentative, word.segmentIndex]),
    [
      ["Hello", false, 0],
      ["there", false, 0],
      ["friend.", true, -1],
    ]
  );
});

test("the same final segment is not added twice", () => {
  const state = caption.createState();
  const segment = result(true, 0, 1, "Hello", [["hello", "Hello"]]);
  caption.applyResult(state, segment);
  caption.applyResult(state, segment);
  assert.deepEqual(
    caption.visibleWords(state).map((word) => word.text),
    ["Hello"]
  );
});

test("clicking a later sentence marks earlier words dead and keeps the rest live", () => {
  const state = caption.createState();
  caption.applyResult(state, result(true, 0, 2, "Nice to meet you. Tell me about yourself.", [
    ["nice", "Nice"],
    ["to", "to"],
    ["meet", "meet"],
    ["you", "you."],
    ["tell", "Tell"],
    ["me", "me"],
    ["about", "about"],
    ["yourself", "yourself."],
  ]));
  caption.selectSentence(state, 4);
  assert.deepEqual(
    caption.visibleWords(state).filter((word) => word.isDead).map((word) => word.text),
    ["Nice", "to", "meet", "you."]
  );
  assert.deepEqual(
    caption.visibleWords(state).filter((word) => word.isSelected).map((word) => word.text),
    ["Tell", "me", "about", "yourself."]
  );
  assert.equal(caption.liveText(state), "Tell me about yourself.");
  assert.equal(state.detectionStart, 0);

  caption.selectSentence(state, 0);
  assert.equal(caption.liveText(state), "Nice to meet you. Tell me about yourself.");
});

test("dead-capture marks committed words and leaves the tentative tail", () => {
  const state = caption.createState();
  caption.applyResult(state, result(true, 0, 1, "Hello there.", [
    ["hello", "Hello"],
    ["there", "there."],
  ]));
  caption.applyResult(state, result(false, 1, 0.4, "friend", [["friend", "friend"]]));
  caption.selectSentence(state, 0);
  caption.markAllDead(state);
  assert.equal(caption.visibleWords(state).filter((word) => !word.isTentative).every((word) => word.isDead), true);
  assert.equal(caption.visibleWords(state).at(-1).isTentative, true);
  assert.equal(caption.visibleWords(state).at(-1).isDead, false);
  assert.equal(caption.visibleWords(state).at(-1).isActiveWord, true);
  assert.equal(caption.liveText(state), "friend");
  assert.equal(caption.hasSelection(state), false);
  assert.equal(caption.exportText(state), "Hello there.");
});

test("capture pastes live words, marks them dead, and keeps newer speech live", () => {
  const state = caption.createState();
  caption.applyResult(state, result(true, 0, 1, "Nice to meet you.", [
    ["nice", "Nice"],
    ["to", "to"],
    ["meet", "meet"],
    ["you", "you."],
  ]));
  caption.markAllDead(state);
  caption.applyResult(state, result(true, 1, 1, "What was your last project?", [
    ["what", "What"],
    ["was", "was"],
    ["your", "your"],
    ["last", "last"],
    ["project", "project?"],
  ]));
  assert.equal(caption.captureLive(state), "What was your last project? ");
  assert.equal(caption.liveText(state), "");
  assert.equal(caption.visibleWords(state).every((word) => word.isDead), true);
  assert.equal(caption.exportText(state), "Nice to meet you. What was your last project?");
});

test("capture keeps a tentative phrase dead after it commits", () => {
  const state = caption.createState();
  caption.applyResult(state, result(true, 0, 1, "Hello", [["hello", "Hello"]]));
  caption.applyResult(state, result(false, 1, 0.4, "there now", [
    ["there", "there"],
    ["now", "now"],
  ]));
  assert.equal(caption.captureLive(state), "Hello there now ");
  caption.applyResult(state, result(true, 1, 0.8, "there now friend", [
    ["there", "there"],
    ["now", "now"],
    ["friend", "friend"],
  ]));
  assert.deepEqual(
    caption.visibleWords(state).map((word) => [word.text, word.isDead, word.isTentative]),
    [
      ["Hello", true, false],
      ["there", true, false],
      ["now", true, false],
      ["friend", false, false],
    ]
  );
  assert.equal(caption.liveText(state), "friend");
});

test("a comma starts the next clause, and a tentative word is not clickable", () => {
  const state = caption.createState();
  caption.applyResult(state, result(true, 0, 1, "Hello, there friend", [
    ["hello", "Hello,"],
    ["there", "there"],
    ["friend", "friend"],
  ]));
  caption.applyResult(state, result(false, 1, 0.3, "today", [["today", "today"]]));
  caption.selectSentence(state, 3);
  assert.equal(caption.liveText(state), "Hello, there friend today");
  caption.selectSentence(state, 1);
  assert.deepEqual(
    caption.visibleWords(state).filter((word) => word.isDead).map((word) => word.text),
    ["Hello,"]
  );
  assert.equal(caption.liveText(state), "there friend today");
  assert.equal(caption.visibleWords(state).some((word) => word.isTentative && word.isSelected), false);
});

test("caption history is kept", () => {
  const state = caption.createState();
  for (let i = 0; i < 3001; i += 1) {
    caption.applyResult(state, result(true, i, 0.1, "word", [["word", "word"]]));
  }
  assert.equal(caption.visibleWords(state).length, 3001);
});

test("clear removes the caption and the selection", () => {
  const state = caption.createState();
  caption.applyResult(state, result(true, 0, 1, "Hello", [["hello", "Hello"]]));
  caption.selectSentence(state, 0);
  caption.clearCaption(state);
  assert.equal(caption.textToCopy(state), "");
  assert.equal(caption.hasSelection(state), false);
});
