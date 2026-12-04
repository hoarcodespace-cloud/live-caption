class PcmProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const channels = inputs[0] || [];
    const copies = [];
    for (let i = 0; i < channels.length; i += 1) {
      if (channels[i] && channels[i].length) copies.push(channels[i].slice(0));
    }
    if (copies.length) this.port.postMessage(copies);
    return true;
  }
}

registerProcessor("pcm-processor", PcmProcessor);
