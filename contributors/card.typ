#let profile = if "profile" in sys.inputs {
  json(sys.inputs.profile)
} else {
  let profile = json("../public/contributors/george-miao/profile.json")
  let first = profile.card.first
  let login = lower(profile.login)
  let rank = 1
  for person in json("../public/contributors/collection.json").people {
    let date = person.card.first
    if date < first or (date == first and lower(person.login) < login) {
      rank += 1
    }
  }
  // Typst cannot load the remote avatar in the published profile.
  profile + (avatar: none, contributorNumber: rank)
}
#let logo = image(sys.inputs.at("logo", default: "../assets/colored-with-text.svg"), height: 60pt)

#let size = json("card-size.json")
#let card-width = size.width * 1pt
#let card-height = card-width * size.ratioHeight / size.ratioWidth
#let card-inset = (x: 70pt, y: 66pt)
#let output = sys.inputs.at("output", default: "preview")
#let page-scale = if output == "pdf" { size.ratioWidth * 0.01mm / card-width } else { 1.0 }
#let ink = rgb("#172528")
#let muted = rgb("#495d62")
#let teal = rgb("#006f83")
#let rule = rgb("#aab8bb")
#let added-ink = rgb("#176a51")
#let removed-ink = rgb("#a74534")
#let trace-colors = ("#007784", "#a94c39", "#325d96")

#let sans = ("Space Grotesk", "Noto Sans CJK JP")
#let mono = "IBM Plex Mono"

#set document(date: none)
#set page(
  width: card-width * page-scale,
  height: card-height * page-scale,
  margin: (x: card-inset.x * page-scale, y: card-inset.y * page-scale),
  fill: if output == "artwork" { none } else {
    gradient.linear(
      rgb("#ecedee"),
      rgb("#f1f2f3"),
      rgb("#f5f6f7"),
      rgb("#f6f7f8"),
      rgb("#f5f6f7"),
      rgb("#f1f2f3"),
      rgb("#ecedee"),
      angle: 18.4deg,
    )
  },
  background: if output == "artwork" { none } else {
    align(center + horizon, rect(
      width: (card-width - 1pt) * page-scale,
      height: (card-height - 1pt) * page-scale,
      stroke: (rest: 1pt * page-scale + rgb("#fbfcfc"), bottom: 1pt * page-scale + rgb("#b3bdc0")),
    ))
  },
)
#set text(font: sans, fill: ink, top-edge: "bounds", bottom-edge: "bounds", cjk-latin-spacing: none)

#let one-line(value) = value.trim().replace(regex("\\s+"), " ")

#let number(n) = if n < 1000 {
  str(n)
} else {
  number(calc.div-euclid(n, 1000)) + "," + ("00" + str(calc.rem-euclid(n, 1000))).slice(-3)
}

#let count-label(n, singular) = number(n) + " " + singular + if n == 1 { "" } else { "s" }
#let month(date) = datetime(
  year: int(date.slice(0, 4)),
  month: int(date.slice(5, 7)),
  day: int(date.slice(8, 10)),
).display("[month repr:short] [year]")

#let fit-text(value, size, width, min-size: 18pt, ..style) = {
  let render(value, size) = text(size: size, ..style, value)
  let full = render(value, size)
  let full-width = measure(full).width
  if full-width <= width { return full }

  let smaller = calc.max(min-size, calc.floor(size / 1pt * width / full-width) * 1pt)
  let fitted = render(value, smaller)
  if measure(fitted).width <= width { return fitted }

  // Keep grapheme clusters intact when a shortened line still does not fit.
  let letters = value.clusters()
  let low = 0
  let high = letters.len()
  while low < high {
    let mid = calc.div-euclid(low + high + 1, 2)
    if measure(render(letters.slice(0, mid).join() + "…", smaller)).width <= width {
      low = mid
    } else {
      high = mid - 1
    }
  }
  render(letters.slice(0, low).join() + "…", smaller)
}

#let card-header(profile) = {
  let avatar = if profile.avatar == none { none } else {
    image(profile.avatar, width: 96pt, height: 96pt, fit: "cover")
  }
  let name = if profile.name == none { "" } else { one-line(profile.name) }
  let badge = text(30pt, font: mono, weight: 500, fill: muted, "#" + str(profile.contributorNumber))
  let identity = block(width: 100%, layout(size => {
    let display-name = fit-text(
      if name == "" { profile.login } else { name },
      66pt,
      size.width - measure(badge).width - 12pt,
      weight: "bold",
      min-size: 34pt,
    )
    stack(
      spacing: 12pt,
      display-name + h(12pt) + badge,
      text(25pt, font: mono, weight: 500, fill: teal, "@" + profile.login),
    )
  }))
  let identity-and-logo = (identity, logo)
  grid(
    columns: if avatar == none { (1fr, auto) } else { (auto, 1fr, auto) },
    column-gutter: 24pt,
    align: top,
    ..if avatar == none { identity-and-logo } else { (avatar,) + identity-and-logo },
  )
}

#let front-stats(card, has-packages) = {
  let total = fit-text(number(card.pullRequests), 105pt, 228pt - 10pt - measure(text(23pt, "PR's")).width, weight: 500)
  let delta(value, color) = fit-text(value, 25pt, 228pt, font: mono, weight: 500, fill: color)
  grid(
    columns: 1fr,
    rows: (150pt, 3pt, 150pt),
    row-gutter: 20pt,
    grid.cell(align: bottom, total + h(10pt) + text(23pt, fill: muted, "PR's")),
    if has-packages {
      pad(left: -card-inset.x, rect(width: 100%, height: 3pt, stroke: none, fill: ink))
    },
    grid.cell(align: top, stack(
      spacing: 8pt,
      delta("+" + number(card.additions), added-ink),
      delta("-" + number(card.deletions), removed-ink),
    )),
  )
}

#let package-row-height = 54

// The traces use coordinates relative to their own drawing, not the page.
#let package-traces(count) = layout(size => {
  let width = size.width / 1pt
  let height = count * package-row-height
  let middle = height / 2
  let end = width - 8
  let paths = range(count)
    .map(index => {
      let y = (index + 0.5) * package-row-height
      let x = 52 + 10 * index
      let bend = x + calc.abs(y - middle)
      let color = trace-colors.at(calc.rem-euclid(index, trace-colors.len()))
      (
        "<path d='M "
          + str(x)
          + " "
          + str(middle)
          + " L "
          + str(bend)
          + " "
          + str(y)
          + " H "
          + str(end)
          + "' fill='none' stroke='"
          + color
          + "' stroke-width='4'/>"
          + "<rect x='"
          + str(end - 6)
          + "' y='"
          + str(y - 6)
          + "' width='12' height='12' fill='#e8eff0' stroke='"
          + color
          + "' stroke-width='2'/>"
      )
    })
    .join()
  image(
    bytes(
      "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 "
        + str(width)
        + " "
        + str(height)
        + "'>"
        + paths
        + "<path d='M 0 "
        + str(middle)
        + " H "
        + str(52 + 10 * (count - 1))
        + "' stroke='#172528' stroke-width='3'/></svg>",
    ),
    width: 100%,
    height: height * 1pt,
  )
})

#let card-front(card) = {
  let limit = 7
  let packages = card.packages
  let rows = packages.slice(0, calc.min(limit, packages.len()))
  let label = if packages.len() > limit { "PACKAGE (Top " + str(limit) + " of " + str(packages.len()) + ")" } else {
    "PACKAGE"
  }
  let heading = text.with(21pt, font: mono, weight: 500, fill: muted)
  let counts = grid(
    columns: (1fr, auto),
    row-gutter: 12pt,
    align: (left + horizon, right + horizon),
    heading(label), heading("#PR"),
  )
  let list = if rows.len() == 0 {
    text(22pt, fill: muted, "No recorded package changes")
  } else {
    grid(
      columns: (1fr, 68pt),
      rows: package-row-height * 1pt,
      align: (left + horizon, right + horizon),
      ..rows
        .map(package => (
          stack(
            spacing: 3pt,
            fit-text(package.name, 27pt, 300pt, weight: 600),
            fit-text(package.repo, 19pt, 300pt, fill: muted),
          ),
          text(27pt, font: mono, weight: 500, fill: teal, number(package.pullRequests)),
        ))
        .flatten(),
    )
  }
  grid(
    columns: (1fr, 377pt),
    column-gutter: 18pt,
    row-gutter: 12pt,
    align: left + horizon,
    [], counts,
    grid(
      columns: (246pt, 1fr),
      align: left + horizon,
      front-stats(card, rows.len() > 0), if rows.len() > 0 { package-traces(rows.len()) },
    ),
    list,
  )
}

#let line-changes(pull) = {
  let metrics = (
    ("+" + number(pull.additions), "lines added", added-ink),
    ("-" + number(pull.deletions), "lines removed", removed-ink),
  )
  let values = grid(
    columns: (1fr, 1fr),
    column-gutter: 16pt,
    align: right,
    ..metrics.map(((value, caption, color)) => stack(
      spacing: 12pt,
      fit-text(value, 38pt, 140pt, font: mono, weight: 500, fill: color),
      text(19pt, fill: muted, caption),
    )),
  )
  let changed = pull.additions + pull.deletions
  let bar = if changed == 0 {
    rect(width: 100%, height: 5pt, fill: rule, stroke: none)
  } else {
    let share = pull.additions / changed
    let segment(color) = rect(width: 100%, height: 5pt, fill: color, stroke: none)
    if share == 0 { segment(removed-ink) } else if share == 1 { segment(added-ink) } else {
      grid(
        columns: (share * 1fr, (1 - share) * 1fr),
        segment(added-ink), segment(removed-ink),
      )
    }
  }
  stack(spacing: 18pt, values, bar)
}

#let pull-details(pull, label) = {
  let state = upper(pull.state.slice(0, 1)) + lower(pull.state.slice(1))
  stack(
    spacing: 22pt,
    grid(
      columns: (1fr, auto),
      text(22pt, font: mono, weight: 500, fill: teal, label),
      text(22pt, font: mono, fill: muted, pull.createdAt.slice(0, 10)),
    ),
    grid(
      columns: (1fr, 310pt),
      column-gutter: 26pt,
      stack(
        fit-text(one-line(pull.title), 38pt, 737pt, weight: 500, min-size: 25pt),
        40pt,
        fit-text(pull.repo + " #" + str(pull.number), 23pt, 737pt, font: mono, fill: muted),
        10pt,
        text(22pt, fill: muted, state + " · " + count-label(pull.changedFiles, "file") + " changed"),
      ),
      grid.cell(stroke: (left: rule), inset: (left: 24pt), align: horizon, line-changes(pull)),
    ),
  )
}

#let card-back(pulls) = if pulls.len() == 2 {
  stack(
    spacing: 24pt,
    pull-details(pulls.first(), "MOST RECENT PULL REQUEST"),
    line(length: 100%, stroke: rule),
    pull-details(pulls.last(), "FIRST PULL REQUEST"),
  )
} else if pulls.len() == 1 {
  pull-details(pulls.first(), "FIRST PULL REQUEST")
} else {
  align(center, text(33pt, "No credited pull requests"))
}

#let card-face(body, footer: none) = grid(
  columns: 1fr,
  rows: (auto, 1fr, auto),
  row-gutter: 24pt,
  card-header(profile),
  grid.cell(align: horizon, body),
  ..if footer == none { () } else { (footer,) },
)

#let front = context card-face(
  card-front(profile.card),
  footer: grid(
    columns: (1fr, auto),
    align: bottom,
    stack(
      spacing: 8pt,
      text(21pt, font: mono, weight: 500, fill: muted, "SINCE"),
      text(31pt, weight: 500, month(profile.card.first)),
    ),
    text(18pt, font: mono, fill: muted, "compio.rs"),
  ),
)
#let back = context card-face(card-back(profile.card.pulls))

#let render-face(body) = {
  if output != "pdf" { return body }
  scale(
    page-scale * 100%,
    origin: top + left,
    reflow: true,
    block(
      width: card-width - 2 * card-inset.x,
      height: card-height - 2 * card-inset.y,
      body,
    ),
  )
}

#render-face(front)
#pagebreak()
#render-face(back)
