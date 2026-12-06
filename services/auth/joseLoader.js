'use strict';

let josePromise = null;

function loadJose() {
  if (!josePromise) {
    josePromise = import('jose');
  }
  return josePromise;
}

module.exports = { loadJose };
