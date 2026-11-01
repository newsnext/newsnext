const placeholderName = /^(?:props|value|rest|i18n|data|result|item|event|context|query|params|options|state|ref|root|element|sortable|setValue|setState)\d+$|Style\d+$/

export default {
  name: "newsnext/semantic-names",
  plugins: {
    newsnext: {
      rules: {
        "semantic-names": {
          meta: {
            type: "suggestion",
            schema: [],
            messages: { placeholder: "Use a semantic name instead of '{{name}}'; numbered placeholder names are forbidden." },
          },
          create(context) {
            function checkBinding(node) {
              if (!node) return
              if (node.type === "Identifier") {
                if (placeholderName.test(node.name))
                  context.report({ node, messageId: "placeholder", data: { name: node.name } })
              } else if (node.type === "ObjectPattern") {
                for (const property of node.properties)
                  checkBinding(property.type === "RestElement" ? property.argument : property.value)
              } else if (node.type === "ArrayPattern") {
                node.elements.forEach(checkBinding)
              } else if (node.type === "RestElement") {
                checkBinding(node.argument)
              } else if (node.type === "AssignmentPattern") {
                checkBinding(node.left)
              } else if (node.type === "TSParameterProperty") {
                checkBinding(node.parameter)
              }
            }
            return {
              "VariableDeclarator": node => checkBinding(node.id),
              ":function": node => node.params.forEach(checkBinding),
              "ImportSpecifier": node => checkBinding(node.local),
              "ImportDefaultSpecifier": node => checkBinding(node.local),
              "ImportNamespaceSpecifier": node => checkBinding(node.local),
            }
          },
        },
      },
    },
  },
  rules: { "newsnext/semantic-names": "error" },
}
