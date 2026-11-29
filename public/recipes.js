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
})();
