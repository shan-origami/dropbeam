/* Injected into the DropBeam web app inside the Android WebView.
 *
 * The web app downloads by creating an <a download> pointing at a blob: URL and
 * clicking it. WebView cannot save blob URLs on its own, so we intercept that
 * click, read the blob in slices and hand the bytes to the native side, which
 * writes them into the device's Downloads collection.
 */
(function () {
  if (window.__dropbeamNativeHook) return
  var bridge = window.DropBeamNative
  if (!bridge) return
  window.__dropbeamNativeHook = true

  var SLICE = 512 * 1024

  function save(blob, name) {
    if (!blob) return
    var failed = false

    function fail() {
      if (failed) return
      failed = true
      try {
        bridge.abort()
      } catch (e) {}
    }

    bridge.begin(String(name || 'download'), blob.type || 'application/octet-stream')

    function step(offset) {
      if (failed) return
      if (offset >= blob.size) {
        bridge.end()
        return
      }
      var reader = new FileReader()
      reader.onerror = fail
      reader.onload = function () {
        var result = String(reader.result || '')
        var comma = result.indexOf(',')
        var payload = comma >= 0 ? result.slice(comma + 1) : ''
        var ok = false
        try {
          ok = bridge.chunk(payload)
        } catch (e) {
          ok = false
        }
        if (!ok) {
          fail()
          return
        }
        step(offset + SLICE)
      }
      reader.readAsDataURL(blob.slice(offset, offset + SLICE))
    }

    step(0)
  }

  document.addEventListener(
    'click',
    function (event) {
      var target = event.target
      var anchor = target && target.closest ? target.closest('a[download]') : null
      if (!anchor || !anchor.href || anchor.href.indexOf('blob:') !== 0) return
      event.preventDefault()
      event.stopPropagation()
      var name = anchor.getAttribute('download') || 'download'
      fetch(anchor.href)
        .then(function (response) {
          return response.blob()
        })
        .then(function (blob) {
          save(blob, name)
        })
        .catch(function () {})
    },
    true,
  )
})()
