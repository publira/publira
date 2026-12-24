/// A row the reader can mark read: an announcement, or a notification.
abstract interface class ReadMarkable<T> {
  String get id;
  bool get isRead;

  /// This row, read.
  T markedRead();
}

/// What the reader marked read on one list, kept apart from the pages read so
/// far and laid over each row as it is drawn.
///
/// A mark can answer while a page is still in flight, and that page was taken
/// before the mark landed, so it carries the row unread. Read state never goes
/// back, so a row marked here is read whatever the page it arrived in says.
class ReadMarks<T extends ReadMarkable<T>> {
  final _ids = <String>{};

  /// Forgets every mark, for a list read again for another reader.
  void clear() => _ids.clear();

  /// [row], read when it was marked here.
  T over(T row) => _ids.contains(row.id) ? row.markedRead() : row;

  /// Records the row [id] names as read.
  void markOne(String id) => _ids.add(id);

  /// Records every row of [rows] as read.
  ///
  /// A page in flight holds rows the mark does not cover, so the list asks for
  /// that page again after this.
  void markAll(Iterable<T> rows) => _ids.addAll(rows.map((row) => row.id));
}
