(function() {
  const originalFetch = window.fetch;
  window.fetch = async function(...args) {
    const url = typeof args[0] === 'string' ? args[0] : args[0].url;
    const options = args[1] || {};

    if (url.includes('UserByScreenName')) {
      window.dispatchEvent(new CustomEvent('AntiBlueCapturedUrl', { detail: url.split('?')[0] }));
    }

    if (options.headers) {
      const headers = new Headers(options.headers);
      const auth = headers.get('authorization');
      const csrf = headers.get('x-csrf-token');
      
      if (auth && auth.startsWith('Bearer ')) {
        window.dispatchEvent(new CustomEvent('AntiBlueCapturedToken', { detail: auth }));
      }
      if (csrf) {
        window.dispatchEvent(new CustomEvent('AntiBlueCapturedCsrf', { detail: csrf }));
      }
    }
    return originalFetch.apply(this, args);
  };

  const XHR = XMLHttpRequest.prototype;
  const open = XHR.open;
  const setRequestHeader = XHR.setRequestHeader;

  XHR.open = function(method, url) {
    this._url = url;
    if (url.includes('UserByScreenName')) {
      window.dispatchEvent(new CustomEvent('AntiBlueCapturedUrl', { detail: url.split('?')[0] }));
    }
    return open.apply(this, arguments);
  };

  XHR.setRequestHeader = function(header, value) {
    const h = header.toLowerCase();
    if (h === 'authorization' && value.startsWith('Bearer ')) {
      window.dispatchEvent(new CustomEvent('AntiBlueCapturedToken', { detail: value }));
    }
    if (h === 'x-csrf-token') {
      window.dispatchEvent(new CustomEvent('AntiBlueCapturedCsrf', { detail: value }));
    }
    return setRequestHeader.apply(this, arguments);
  };
})();
