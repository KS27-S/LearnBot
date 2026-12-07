class ProviderTimeoutError extends Error {
  constructor(message) {
    super(message || "Le fournisseur d'IA a dépassé le délai maximal.");
    this.name = "ProviderTimeoutError";
    this.code = "PROVIDER_TIMEOUT";
  }
}

function estErreurTimeout(error) {
  return Boolean(
    error &&
      (error instanceof ProviderTimeoutError ||
        error.name === "ProviderTimeoutError" ||
        error.code === "PROVIDER_TIMEOUT")
  );
}

async function avecDelaiMax(fabrique, delaiMs) {
  const controleur = new AbortController();
  let delaiExpire = false;
  let minuteur = null;

  const expiration = new Promise(function (_resolve, rejeter) {
    if (!Number.isFinite(delaiMs) || delaiMs <= 0) {
      return;
    }

    minuteur = setTimeout(function () {
      delaiExpire = true;
      controleur.abort();
      rejeter(new ProviderTimeoutError());
    }, delaiMs);

    if (typeof minuteur.unref === "function") {
      minuteur.unref();
    }
  });

  try {
    return await Promise.race([
      Promise.resolve().then(function () {
        return fabrique(controleur.signal);
      }),
      expiration,
    ]);
  } catch (error) {
    if (delaiExpire || estErreurTimeout(error)) {
      throw new ProviderTimeoutError();
    }

    throw error;
  } finally {
    if (minuteur !== null) {
      clearTimeout(minuteur);
    }
  }
}

module.exports = {
  ProviderTimeoutError,
  estErreurTimeout,
  avecDelaiMax,
};
