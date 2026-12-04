(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.captionModel = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function createState() {
    return {
      words: [],
      pendingDead: [],
      detectionStart: null,
      lastFinalMarker: "",
      nextSegment: 0,
    };
  }

  function createWord(text, segmentIndex, isTentative) {
    return {
      text,
      segmentIndex,
      isTentative,
      isDead: false,
      isSelected: false,
    };
  }

  function isClauseEnd(text) {
    return /[.,;:?!]["')\]]*$/.test(String(text || ""));
  }

  function clauseBounds(words, index) {
    let start = 0;
    for (let i = 0; i < index; i += 1) {
      if (isClauseEnd(words[i].text)) start = i + 1;
    }
    let end = words.length;
    for (let i = start; i < words.length; i += 1) {
      if (isClauseEnd(words[i].text)) {
        end = i + 1;
        break;
      }
    }
    return [start, end];
  }

  function splitText(transcript) {
    return String(transcript || "")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  }

  function textsOf(alternative) {
    if (!alternative) return [];
    if (Array.isArray(alternative.words) && alternative.words.length > 0) {
      return alternative.words
        .map((word) =>
          String(word.punctuated_word || word.punctuatedWord || word.word || "").trim()
        )
        .filter(Boolean);
    }
    return splitText(alternative.transcript);
  }

  function markerFor(result) {
    if (typeof result.start !== "number" || typeof result.duration !== "number") return "";
    return `${result.start.toFixed(3)}:${result.duration.toFixed(3)}`;
  }

  function dropTentative(state) {
    if (state.words.some((word) => word.isTentative)) {
      state.words = state.words.filter((word) => !word.isTentative);
    }
  }

  function matchPending(state, words, consume) {
    let matched = 0;
    for (const word of words) {
      if (matched < state.pendingDead.length && word.text === state.pendingDead[matched]) {
        word.isDead = true;
        matched += 1;
      } else {
        break;
      }
    }
    if (!consume) return;
    state.pendingDead.splice(0, matched);
    if (matched === 0) state.pendingDead = [];
  }

  function applyResult(state, result) {
    if (!result || result.type !== "Results") return;
    const texts = textsOf(result.channel && result.channel.alternatives && result.channel.alternatives[0]);
    if (result.is_final) {
      const marker = markerFor(result);
      if (texts.length && marker && marker === state.lastFinalMarker) {
        dropTentative(state);
        return;
      }
      dropTentative(state);
      if (texts.length) {
        const segmentIndex = state.nextSegment;
        state.nextSegment += 1;
        const committed = texts.map((text) => createWord(text, segmentIndex, false));
        matchPending(state, committed, true);
        if (state.detectionStart != null) {
          committed.forEach((word) => {
            if (word.segmentIndex < state.detectionStart) word.isDead = true;
          });
        }
        state.words.push(...committed);
        if (marker) state.lastFinalMarker = marker;
      }
      return;
    }
    dropTentative(state);
    const tentative = texts.map((text) => createWord(text, -1, true));
    matchPending(state, tentative, false);
    state.words.push(...tentative);
  }

  function selectSentence(state, index) {
    const numeric = Number(index);
    const word = state.words[numeric];
    if (!word || word.isTentative) return;
    const [start, end] = clauseBounds(state.words, numeric);
    state.words.forEach((item, wordIndex) => {
      if (item.isTentative) {
        item.isSelected = false;
        return;
      }
      item.isDead = wordIndex < start;
      item.isSelected = wordIndex >= start && wordIndex < end;
    });
    state.detectionStart = word.segmentIndex;
  }

  function clearSelection(state) {
    state.words.forEach((word) => {
      word.isSelected = false;
    });
  }

  function clearCaption(state) {
    state.words = [];
    state.pendingDead = [];
    state.detectionStart = null;
    state.lastFinalMarker = "";
    state.nextSegment = 0;
  }

  function visibleWords(state) {
    const last = state.words.length - 1;
    return state.words.map((word, index) => ({
      text: word.text,
      segmentIndex: word.segmentIndex,
      isTentative: word.isTentative,
      isDead: word.isDead,
      isSelected: word.isSelected,
      isActiveWord: word.isTentative && index === last,
    }));
  }

  function liveWords(state) {
    return state.words.filter((word) => !word.isDead);
  }

  function liveText(state) {
    return liveWords(state)
      .map((word) => word.text)
      .join(" ")
      .trim();
  }

  function exportText(state) {
    return state.words
      .filter((word) => !word.isTentative)
      .map((word) => word.text)
      .join(" ")
      .trim();
  }

  function markAllDead(state) {
    state.words.forEach((word) => {
      if (!word.isTentative) word.isDead = true;
      word.isSelected = false;
    });
  }

  function captureLive(state) {
    const live = liveWords(state);
    const body = live
      .map((word) => word.text)
      .join(" ")
      .trim();
    live.forEach((word) => {
      if (word.isTentative) state.pendingDead.push(word.text);
      word.isDead = true;
    });
    clearSelection(state);
    return body ? `${body} ` : "";
  }

  function textToCopy(state) {
    return liveText(state);
  }

  function hasSelection(state) {
    return state.words.some((word) => word.isSelected);
  }

  function hasSkippableWords(state) {
    return state.words.some((word) => !word.isTentative && !word.isDead);
  }

  return {
    createState,
    applyResult,
    selectSentence,
    clearSelection,
    clearCaption,
    visibleWords,
    liveText,
    exportText,
    markAllDead,
    captureLive,
    textToCopy,
    hasSelection,
    hasSkippableWords,
  };
});
