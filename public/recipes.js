(function () {
  var rc = window.rc;
  rc.start(function () {
    rc.apiFetch('/recipes').then(function (list) {
      var ul = document.getElementById('recipeList');
      document.getElementById('recipesEmpty').hidden = list.length > 0;
      list.forEach(function (r) {
        var li = rc.el('li', 'list-row');
        var a = rc.el('a', 'trip-row');
        a.href = 'recipe.html?id=' + r.id;
        a.appendChild(rc.el('span', 'trip-name', r.title));
        a.appendChild(rc.el('span', 'trip-detail', [r.servings ? 'serves ' + rc.fmt(r.servings) : '', r.ingredient_count + ' ingredients'].filter(Boolean).join(' · ')));
        li.appendChild(a);
        ul.appendChild(li);
      });
    }).catch(function (err) { alert(err.message); });
  });

  document.getElementById('convForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var amount = rc.parseAmount(document.getElementById('convQty').value);
    var out = document.getElementById('convOut');
    if (!amount || amount.min == null) { out.textContent = 'Type an amount.'; return; }
    var from = document.getElementById('convFrom').value.trim();
    var to = document.getElementById('convTo').value.trim();
    var name = document.getElementById('convName').value.trim();
    var q = '?qty=' + amount.min + '&from=' + encodeURIComponent(from) + '&to=' + encodeURIComponent(to) + '&name=' + encodeURIComponent(name);
    rc.apiFetch('/recipes/convert' + q).then(function (r) {
      out.textContent = r.result == null
        ? 'Can’t convert ' + (r.from || '?') + ' to ' + (r.to || '?') + (name ? '' : ' without knowing what it is') + '.'
        : rc.fmt(amount.min) + ' ' + r.from + ' = ' + (Math.round(r.result * 100) / 100) + ' ' + r.to;
    }).catch(function (err) { out.textContent = err.message; });
  });
})();
