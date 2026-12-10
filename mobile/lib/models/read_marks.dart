/// A row the reader can mark read: an announcement, or a notification.
abstract interface class ReadMarkable<T> {
  String get id;
  bool get isRead;

  /// This row, read.
  T markedRead();
}

/// What the reader marked read on one list, kept apart from the pages read so
/// far.
///
/// A mark can answer while a page is still in flight, and that page was taken
/// before the mark landed, so it carries the row unread. Read state never goes
/// back, so every page is laid over what was marked here before it reaches
/// the screen, and a mark that answers while the first page is in flight
/// leaves the list loading rather than emptying it.
class ReadMarks<T extends ReadMarkable<T>> {
  final _ids = <String>{};

  /// Forgets every mark, for a list read again for another reader.
  void clear() => _ids.clear();

  /// [page] with every row marked here read.
  List<T> over(Iterable<T> page) => [
    for (final row in page) _ids.contains(row.id) ? row.markedRead() : row,
  ];

  /// Records [id] as read, and answers [rows] with it marked, or `null` while
  /// the first page is in flight: that page takes the mark when it lands.
  List<T>? markOne(List<T>? rows, String id) {
    _ids.add(id);
    return rows == null ? null : over(rows);
  }

  /// Records every row of [rows] as read, and answers them marked, or `null`
  /// while the first page is in flight.
  ///
  /// A page in flight holds rows the mark does not cover, so the list asks for
  /// that page again after this.
  List<T>? markAll(List<T>? rows) {
    if (rows == null) {
      return null;
    }
    _ids.addAll([for (final row in rows) row.id]);
    return [for (final row in rows) row.markedRead()];
  }
}
