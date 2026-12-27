// Instance identity belongs to the host. The frame never supplies a placement ID.
function invoke(method, args) {
  return new Promise((resolve, reject) => {
    const { port1, port2 } = new MessageChannel()
    const finish = () => {
      clearTimeout(timeout)
      port1.postMessage({ type: "cancel" })
      port1.close()
    }
    const timeout = setTimeout(() => {
      finish()
      reject(new Error("Widget request timed out"))
    }, 60000)
    port1.onmessage = ({ data }) => {
      finish()
      if (data.type === "data") resolve(data.data)
      else reject(Object.assign(new Error(data.error?.message ?? "Widget request failed"), { code: data.error?.code }))
    }
    try {
      parent.postMessage({ type: "newsnext.widget.sdk", version: 1, request: { method: `instance.${method}`, ...args } }, "*", [port2])
      port1.postMessage({ type: "next" })
    } catch (error) {
      finish()
      reject(error)
    }
  })
}

export const widget = Object.freeze({
  refresh: () => invoke("refresh"),
  actions: { execute: (name, input) => invoke("execute", { name, input }) },
  storage: {
    get: key => invoke("get", { key }),
    set: (key, value) => invoke("set", { key, value }),
    delete: key => invoke("delete", { key }),
  },
})
