// A run that does nothing for a long time: the stand-in for a parser run that is still going when its caller dies.
setTimeout(() => {}, 10 * 60 * 1000);
